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

    // Red fascia band: "HJÄRTAT" — high-res 2048x128 aspect-corrected for razor-sharp lettering on 15.72x0.78 fascia
    const fCanvas = document.createElement('canvas');
    fCanvas.width = 2048; fCanvas.height = 128;
    const fCtx = fCanvas.getContext('2d');
    if (fCtx) {
        fCtx.fillStyle = '#c91d22';
        fCtx.fillRect(0, 0, 2048, 128);
        fCtx.fillStyle = 'rgba(0,0,0,0.18)';
        fCtx.fillRect(0, 116, 2048, 12);
        fCtx.save();
        // Compensate for 20.15:1 fascia vs 16:1 canvas aspect so letters have crisp, unstretched proportions
        fCtx.translate(1090, 66);
        fCtx.scale(0.80, 1.0);
        fCtx.fillStyle = '#ffffff';
        fCtx.font = '900 88px Arial, Helvetica, sans-serif';
        fCtx.textAlign = 'center';
        fCtx.textBaseline = 'middle';
        fCtx.fillText('HJÄRTAT', 0, 0);
        fCtx.restore();
    }
    const fascia = new THREE.CanvasTexture(fCanvas);
    fascia.colorSpace = THREE.SRGBColorSpace;
    fascia.anisotropy = 8;
    fascia.minFilter = THREE.LinearMipmapLinearFilter;
    fascia.magFilter = THREE.LinearFilter;

    // White projecting square box: "ICA nära" (high-res 512x512)
    const lCanvas = document.createElement('canvas');
    lCanvas.width = 512; lCanvas.height = 512;
    const lCtx = lCanvas.getContext('2d');
    if (lCtx) {
        lCtx.fillStyle = '#f4f4f2';
        lCtx.fillRect(0, 0, 512, 512);
        lCtx.strokeStyle = '#d4d4d0';
        lCtx.lineWidth = 12;
        lCtx.strokeRect(6, 6, 500, 500);
        lCtx.fillStyle = '#c91d22';
        lCtx.font = '900 208px Arial, Helvetica, sans-serif';
        lCtx.textAlign = 'center';
        lCtx.textBaseline = 'middle';
        lCtx.fillText('ICA', 256, 184);
        lCtx.fillRect(56, 304, 172, 56);
        lCtx.font = 'bold 96px Arial, Helvetica, sans-serif';
        lCtx.textAlign = 'left';
        lCtx.fillText('nära', 248, 332);
    }
    const logoBox = new THREE.CanvasTexture(lCanvas);
    logoBox.colorSpace = THREE.SRGBColorSpace;
    logoBox.anisotropy = 8;
    logoBox.minFilter = THREE.LinearMipmapLinearFilter;
    logoBox.magFilter = THREE.LinearFilter;

    // Corner black sign: "Öppet alla dagar 7-21" (high-res 512x384)
    const oCanvas = document.createElement('canvas');
    oCanvas.width = 512; oCanvas.height = 384;
    const oCtx = oCanvas.getContext('2d');
    if (oCtx) {
        oCtx.fillStyle = '#191b1e';
        oCtx.fillRect(0, 0, 512, 384);
        oCtx.strokeStyle = '#3b3e42';
        oCtx.lineWidth = 12;
        oCtx.strokeRect(6, 6, 500, 372);
        oCtx.fillStyle = '#f2f2ee';
        oCtx.font = 'bold 52px Arial, Helvetica, sans-serif';
        oCtx.textAlign = 'center';
        oCtx.fillText('Öppet alla dagar', 256, 92);
        oCtx.font = '900 188px Arial, Helvetica, sans-serif';
        oCtx.fillText('7-21', 256, 268);
    }
    const openSign = new THREE.CanvasTexture(oCanvas);
    openSign.colorSpace = THREE.SRGBColorSpace;
    openSign.anisotropy = 8;
    openSign.minFilter = THREE.LinearMipmapLinearFilter;
    openSign.magFilter = THREE.LinearFilter;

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
        // Warm brown-red brick texture with mortar courses, pale grey concrete basement plinth, dark slate shingled roofs, weathered dark timber belfry
        let churchBrickTex: THREE.CanvasTexture | null = null;
        if (typeof document !== 'undefined') {
            const bc = document.createElement('canvas');
            bc.width = 512; bc.height = 512;
            const bctx = bc.getContext('2d');
            if (bctx) {
                bctx.fillStyle = '#9a9389'; // Mortar joints
                bctx.fillRect(0, 0, 512, 512);
                const rows = 16;
                const cols = 8;
                const rh = 512 / rows;
                const cw = 512 / cols;
                const mortar = 3;
                let seed = 7319;
                const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
                for (let r = 0; r < rows; r++) {
                    const offset = (r % 2) * (cw * 0.5);
                    for (let c = -1; c <= cols; c++) {
                        const bx = c * cw + offset;
                        const by = r * rh;
                        const v = (rng() - 0.5) * 26;
                        const cr = Math.min(255, Math.max(40, Math.round(138 + v)));
                        const cg = Math.min(255, Math.max(25, Math.round(74 + v * 0.55)));
                        const cb = Math.min(255, Math.max(20, Math.round(48 + v * 0.40)));
                        bctx.fillStyle = `rgb(${cr},${cg},${cb})`;
                        bctx.fillRect(bx + mortar * 0.5, by + mortar * 0.5, cw - mortar, rh - mortar);
                    }
                }
            }
            churchBrickTex = new THREE.CanvasTexture(bc);
            churchBrickTex.colorSpace = THREE.SRGBColorSpace;
            churchBrickTex.wrapS = THREE.RepeatWrapping;
            churchBrickTex.wrapT = THREE.RepeatWrapping;
            churchBrickTex.anisotropy = 8;
        }
        const brickMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: churchBrickTex || undefined,
            bumpMap: churchBrickTex || undefined,
            bumpScale: 0.12,
            roughness: 0.88,
            metalness: 0.03
        });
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
        // West projecting entry vestibule (-X side) + warm bronze double door, stone stairs, handicap ramp, black steel railings & 2 glowing wall lamps (ref #2!)
        const vPlinth = new THREE.BoxGeometry(3.4, 1.3, 6.4); vPlinth.translate(-10.2, 0.65, 0.6); plinthGeos.push(vPlinth);
        const vBody = new THREE.BoxGeometry(3.2, 4.4, 6.2); vBody.translate(-10.2, 1.3 + 2.2, 0.6); brickGeos.push(vBody);
        addHippedRoof(3.2, 6.2, 2.4, -10.2, 5.7, 0.6);
        const doorFrame = new THREE.BoxGeometry(0.18, 2.85, 2.15); doorFrame.translate(-11.80, 2.72, 0.6); trimGeos.push(doorFrame);
        const door = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.65, 1.85), new THREE.MeshStandardMaterial({ color: 0x5c4f3d, roughness: 0.65, metalness: 0.18 }));
        door.position.set(-11.84, 2.62, 0.6);
        churchGroup.add(door);

        // Two glowing wall-mounted entrance lamps flanking the church doors!
        const lampGlowMat = new THREE.MeshBasicMaterial({ color: 0xffe4a0 });
        for (const lz of [0.6 - 1.55, 0.6 + 1.55]) {
            const bracket = new THREE.BoxGeometry(0.32, 0.12, 0.12);
            bracket.translate(-11.96, 3.35, lz);
            metalGeos.push(bracket);
            const cap = new THREE.ConeGeometry(0.22, 0.18, 8);
            cap.translate(-12.08, 3.50, lz);
            metalGeos.push(cap);
            const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), lampGlowMat);
            bulb.position.set(-12.08, 3.32, lz);
            churchGroup.add(bulb);
        }
        const entryLampLight = new THREE.PointLight(0xffcf7a, 14, 14, 1.6);
        entryLampLight.position.set(-12.6, 3.4, 0.6);
        entryLampLight.castShadow = false;
        churchGroup.add(entryLampLight);

        // Raised entry landing + 5 stone steps descending toward -X
        const landing = new THREE.BoxGeometry(2.0, 1.3, 4.4);
        landing.translate(-12.8, 0.65, 0.6);
        plinthGeos.push(landing);
        for (let st = 0; st < 5; st++) {
            const sh = 1.15 - st * 0.22;
            const step = new THREE.BoxGeometry(0.52, sh, 2.6);
            step.translate(-14.05 - st * 0.48, sh * 0.5, 0.6);
            plinthGeos.push(step);
        }

        // L-shaped handicap ramp: slopes down north (-Z) to a mid-landing platform, then turns 90 deg toward -X (same direction as stairs!)
        const ramp1Len = 4.8; // z = -1.6 down to z = -6.4 (y: 1.30 -> 0.65)
        const ramp1Rise = 0.65;
        const ramp1Slope = Math.atan2(ramp1Rise, ramp1Len);
        const ramp1Slab = new THREE.BoxGeometry(1.7, 0.24, Math.hypot(ramp1Len, ramp1Rise));
        ramp1Slab.rotateX(-ramp1Slope);
        ramp1Slab.translate(-12.8, 0.65 + ramp1Rise * 0.5 - 0.08, -1.6 - ramp1Len * 0.5);
        plinthGeos.push(ramp1Slab);
        // Solid concrete support under upper ramp leg
        const ramp1WallShape = new THREE.Shape();
        ramp1WallShape.moveTo(0, 0);
        ramp1WallShape.lineTo(ramp1Len, 0);
        ramp1WallShape.lineTo(ramp1Len, 0.62);
        ramp1WallShape.lineTo(0, 1.24);
        ramp1WallShape.closePath();
        const ramp1Wall = new THREE.ExtrudeGeometry(ramp1WallShape, { depth: 1.62, bevelEnabled: false });
        ramp1Wall.rotateY(Math.PI / 2);
        ramp1Wall.translate(-12.8 - 0.81, 0, -1.6);
        plinthGeos.push(ramp1Wall);

        // Turn platform (red square) at z = -6.4 .. -8.3, x = -13.65 .. -11.95, top at y = 0.65
        const turnPlat = new THREE.BoxGeometry(1.7, 0.65, 1.9);
        turnPlat.translate(-12.8, 0.325, -7.35);
        plinthGeos.push(turnPlat);

        // Lower ramp leg turning west (-X, same direction as stairs!) from x = -13.65 (y = 0.65) down to x = -17.5 (y = 0.05)
        const ramp2Len = 3.85;
        const ramp2Rise = 0.60;
        const ramp2Slope = Math.atan2(ramp2Rise, ramp2Len);
        const ramp2Slab = new THREE.BoxGeometry(Math.hypot(ramp2Len, ramp2Rise), 0.22, 1.9);
        ramp2Slab.rotateZ(ramp2Slope);
        ramp2Slab.translate(-13.65 - ramp2Len * 0.5, 0.30, -7.35);
        plinthGeos.push(ramp2Slab);
        // Tapered concrete wedge under lower ramp leg
        const ramp2WallShape = new THREE.Shape();
        ramp2WallShape.moveTo(0, 0);
        ramp2WallShape.lineTo(ramp2Len, 0);
        ramp2WallShape.lineTo(ramp2Len, 0.60);
        ramp2WallShape.closePath();
        const ramp2Wall = new THREE.ExtrudeGeometry(ramp2WallShape, { depth: 1.82, bevelEnabled: false });
        ramp2Wall.translate(-13.65 - ramp2Len, 0, -7.35 - 0.91);
        plinthGeos.push(ramp2Wall);

        // Helper: black steel picket railing segment between (x1,y1,z1) and (x2,y2,z2)
        const addSteelRailing = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, h = 0.95) => {
            const dx = x2 - x1; const dy = y2 - y1; const dz = z2 - z1;
            const len = Math.hypot(dx, dy, dz);
            if (len < 0.05) return;
            const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(dx, dy, dz).normalize());
            for (const ry of [h, 0.14]) {
                const bar = new THREE.BoxGeometry(len, 0.055, 0.055);
                bar.applyQuaternion(q);
                bar.translate((x1 + x2) * 0.5, (y1 + y2) * 0.5 + ry, (z1 + z2) * 0.5);
                metalGeos.push(bar);
            }
            const pickets = Math.max(2, Math.round(len / 0.38));
            for (let pi = 0; pi <= pickets; pi++) {
                const t = pi / pickets;
                const p = new THREE.BoxGeometry(0.04, h, 0.04);
                p.translate(x1 + dx * t, y1 + dy * t + h * 0.5, z1 + dz * t);
                metalGeos.push(p);
            }
        };

        // Black steel stair handrails + L-shaped ramp railings
        addSteelRailing(-13.8, 1.3, 1.9, -16.3, 0.05, 1.9, 0.95);
        addSteelRailing(-13.8, 1.3, -0.7, -16.3, 0.05, -0.7, 0.95);
        addSteelRailing(-11.9, 1.3, 2.75, -13.8, 1.3, 2.75, 0.95);
        addSteelRailing(-13.8, 1.3, 2.75, -13.8, 1.3, 1.9, 0.95);
        // Landing front rail closing the gap between the north stair handrail and the upper ramp outer rail
        addSteelRailing(-13.8, 1.3, -0.7, -13.65, 1.3, -1.6, 0.95);

        // Upper ramp railings (east inner & west outer)
        addSteelRailing(-11.95, 1.3, -1.6, -11.95, 0.65, -6.4, 0.95);
        addSteelRailing(-13.65, 1.3, -1.6, -13.65, 0.65, -6.4, 0.95);
        // Turn platform east & north edge railings
        addSteelRailing(-11.95, 0.65, -6.4, -11.95, 0.65, -8.3, 0.95);
        addSteelRailing(-11.95, 0.65, -8.3, -13.65, 0.65, -8.3, 0.95);
        // Lower ramp railings (north & south sides sloping down toward -X, connecting directly to perimeter fence!)
        addSteelRailing(-13.65, 0.65, -8.3, -17.5, 0.05, -8.3, 0.95);
        addSteelRailing(-13.65, 0.65, -6.4, -17.5, 0.05, -6.4, 0.95);

        // Black steel perimeter picket fence (NO fence along +Z front courtyard; open in front of handicap ramp & stairs!)
        const fMinX = -17.5, fMaxX = 16.5, fMinZ = -19.5, fMaxZ = 10.5;
        addSteelRailing(fMinX, 0, fMinZ, fMaxX, 0, fMinZ, 1.05); // North side
        addSteelRailing(fMaxX, 0, fMinZ, fMaxX, 0, fMaxZ, 1.05); // East side
        // West side north of handicap ramp (connects seamlessly to north edge of lower ramp at z = -8.3)
        addSteelRailing(fMinX, 0, fMinZ, fMinX, 0, -8.3, 1.05);
        // Flowerbed perimeter fence connecting south edge of lower ramp (z = -6.4) to north stair handrail (z = -0.7)
        addSteelRailing(fMinX, 0, -6.4, fMinX, 0, -0.7, 0.95);
        addSteelRailing(fMinX, 0, -0.7, -16.3, 0, -0.7, 0.95);

        // Greenery & flowerbed in the triangular/rectangular garden bed between ramp, stairs & fence (ref #2 & #4!)
        const gardenSoilMat = new THREE.MeshStandardMaterial({ color: 0x3a2c22, roughness: 0.95 });
        const foliageMat = new THREE.MeshStandardMaterial({ color: 0x3a6434, roughness: 0.88 });
        const flowerPinkMat = new THREE.MeshStandardMaterial({ color: 0xd96b96, roughness: 0.72 });
        const flowerWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf4ecf2, roughness: 0.72 });
        const gardenBed = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 5.4), gardenSoilMat);
        gardenBed.position.set(-15.55, 0.11, -3.55);
        gardenBed.receiveShadow = true;
        churchGroup.add(gardenBed);

        const bushGeos: THREE.BufferGeometry[] = [];
        const pinkGeos: THREE.BufferGeometry[] = [];
        const whiteFlowerGeos: THREE.BufferGeometry[] = [];
        const gardenSpots: Array<[number, number, number]> = [
            [-14.5, -1.5, 0.62], [-15.7, -1.7, 0.55], [-16.7, -1.6, 0.48],
            [-14.4, -2.8, 0.68], [-15.5, -3.1, 0.64], [-16.6, -2.9, 0.54],
            [-14.5, -4.3, 0.62], [-15.6, -4.5, 0.58], [-16.6, -4.4, 0.52],
            [-14.6, -5.5, 0.54], [-15.8, -5.6, 0.50], [-16.7, -5.5, 0.46]
        ];
        for (let gi = 0; gi < gardenSpots.length; gi++) {
            const [gx, gz, gr] = gardenSpots[gi];
            const bush = new THREE.DodecahedronGeometry(gr, 0);
            bush.scale(1.05, 0.72, 1.05);
            bush.translate(gx, 0.22 + gr * 0.42, gz);
            bushGeos.push(bush);
            // Flower clusters peeking out atop the greenery
            for (let fi = 0; fi < 3; fi++) {
                const ang = (gi * 2.1 + fi * 2.09);
                const fx = gx + Math.cos(ang) * gr * 0.52;
                const fz = gz + Math.sin(ang) * gr * 0.52;
                const fy = 0.22 + gr * 0.76 + (fi % 2) * 0.12;
                const fl = new THREE.DodecahedronGeometry(0.16, 0);
                fl.translate(fx, fy, fz);
                if ((gi + fi) % 3 === 0) whiteFlowerGeos.push(fl);
                else pinkGeos.push(fl);
            }
        }
        const bushMesh = new THREE.Mesh(mergeNormalizedGeos(bushGeos), foliageMat);
        bushMesh.castShadow = true; bushMesh.receiveShadow = true;
        churchGroup.add(bushMesh);
        churchGroup.add(new THREE.Mesh(mergeNormalizedGeos(pinkGeos), flowerPinkMat));
        churchGroup.add(new THREE.Mesh(mergeNormalizedGeos(whiteFlowerGeos), flowerWhiteMat));

        // Brightly glowing white cross mounted on the sanctuary front gable (+Z) + halo PointLight
        const crossV = new THREE.BoxGeometry(0.26, 2.4, 0.14); crossV.translate(-2, 8.8, 6.15);
        const crossH = new THREE.BoxGeometry(1.4, 0.26, 0.14); crossH.translate(-2, 9.2, 6.15);
        const brightCrossMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            emissive: 0xfff8e6,
            emissiveIntensity: 3.2,
            roughness: 0.2,
            metalness: 0.05
        });
        const crossMesh = new THREE.Mesh(mergeNormalizedGeos([crossV, crossH]), brightCrossMat);
        churchGroup.add(crossMesh);
        const crossLight = new THREE.PointLight(0xfff6e0, 22, 16, 1.5);
        crossLight.position.set(-2, 9.1, 6.85);
        crossLight.castShadow = false;
        churchGroup.add(crossLight);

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
        // Tall dark exterior chimney flue on parish wing north-east corner (clear of the east windows!)
        const flue = new THREE.BoxGeometry(1.1, 8.6, 0.95);
        flue.translate(14.3, 4.3, -1.65);
        metalGeos.push(flue);
        const smallVent = new THREE.BoxGeometry(0.9, 1.1, 0.9);
        smallVent.translate(8.2, 9.4, 2.4);
        copperGeos.push(smallVent);

        // 3. White-roofed covered walkway awning lowered 0.5m cleanly below the windows (removed protruding right wing)
        const awning1 = new THREE.BoxGeometry(9.8, 0.2, 2.4);
        awning1.rotateX(0.22);
        awning1.translate(-2.0, 2.15, 7.2);
        trimGeos.push(awning1);

        // 4. ICONIC FREESTANDING SWEDISH TIMBER BELFRY ("KLOCKSTAPEL", matching ref #3!)
        const bx = -10.5;
        const bz = -14.5;
        const addTimberBeam = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, thick = 0.42) => {
            const s = new THREE.Vector3(x1, y1, z1);
            const e = new THREE.Vector3(x2, y2, z2);
            const dir = e.clone().sub(s);
            const len = dir.length();
            const g = new THREE.BoxGeometry(thick, len, thick);
            g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
            const m = s.add(e).multiplyScalar(0.5);
            g.translate(m.x, m.y, m.z);
            timberGeos.push(g);
        };

        // 8 angled heavy dark-green timber A-frame struts + horizontal base sills on stone footings (ref #3!)
        const footings: Array<[number, number]> = [
            [-4.2, -3.2], [4.2, -3.2], [-4.2, 3.2], [4.2, 3.2],
            [-1.8, -4.4], [1.8, -4.4], [-1.8, 4.4], [1.8, 4.4]
        ];
        for (const [fx, fz] of footings) {
            const pad = new THREE.BoxGeometry(0.82, 0.55, 0.82);
            pad.translate(bx + fx, 0.27, bz + fz);
            plinthGeos.push(pad);
            addTimberBeam(bx + fx, 0.45, bz + fz, bx + fx * 0.26, 11.2, bz + fz * 0.26, 0.44);
        }
        // Horizontal lower tie-beams connecting outer footings
        addTimberBeam(bx - 4.2, 0.9, bz - 3.2, bx + 4.2, 0.9, bz - 3.2, 0.34);
        addTimberBeam(bx - 4.2, 0.9, bz + 3.2, bx + 4.2, 0.9, bz + 3.2, 0.34);
        addTimberBeam(bx - 4.2, 0.9, bz - 3.2, bx - 4.2, 0.9, bz + 3.2, 0.34);
        addTimberBeam(bx + 4.2, 0.9, bz - 3.2, bx + 4.2, 0.9, bz + 3.2, 0.34);

        // Central steel service ladder climbing up inside the belfry (visible in ref #3!)
        for (const lx of [-0.25, 0.25]) {
            const lr = new THREE.CylinderGeometry(0.035, 0.035, 10.6, 5);
            lr.translate(bx + lx, 5.5, bz);
            metalGeos.push(lr);
        }
        for (let ry = 0.8; ry <= 10.4; ry += 0.55) {
            const rung = new THREE.CylinderGeometry(0.025, 0.025, 0.52, 5);
            rung.rotateZ(Math.PI / 2);
            rung.translate(bx, ry, bz);
            metalGeos.push(rung);
        }

        // Elevated open slatted bell chamber gallery & dark bronze bell
        const plat = new THREE.BoxGeometry(4.2, 0.42, 3.8);
        plat.translate(bx, 11.0, bz);
        timberGeos.push(plat);
        for (const gy of [11.55, 11.95, 12.35]) {
            const rF = new THREE.BoxGeometry(4.3, 0.12, 0.10); rF.translate(bx, gy, bz + 1.9); timberGeos.push(rF);
            const rB = new THREE.BoxGeometry(4.3, 0.12, 0.10); rB.translate(bx, gy, bz - 1.9); timberGeos.push(rB);
            const rL = new THREE.BoxGeometry(0.10, 0.12, 3.8); rL.translate(bx - 2.15, gy, bz); timberGeos.push(rL);
            const rR = new THREE.BoxGeometry(0.10, 0.12, 3.8); rR.translate(bx + 2.15, gy, bz); timberGeos.push(rR);
        }
        const bell = new THREE.ConeGeometry(0.9, 1.4, 10);
        bell.translate(bx, 12.2, bz);
        metalGeos.push(bell);

        // Steeply pitched dark shingled SADDLE/GABLE roof atop belfry (matching ref #3!)
        const bRoofW = 6.6;
        const bRoofD = 5.6;
        const bRoofH = 4.5;
        const bRoofBaseY = 12.6;
        const bGableShape = new THREE.Shape();
        bGableShape.moveTo(-bRoofW * 0.5, 0);
        bGableShape.lineTo(0, bRoofH);
        bGableShape.lineTo(bRoofW * 0.5, 0);
        bGableShape.closePath();
        const bGable = new THREE.ExtrudeGeometry(bGableShape, { depth: bRoofD, bevelEnabled: false });
        bGable.translate(bx, bRoofBaseY, bz - bRoofD * 0.5);
        roofGeos.push(bGable);
        // Sloping roof overhangs
        const bSlopeLen = Math.hypot(bRoofW * 0.5 + 0.55, bRoofH + 0.35);
        const bSlopeAng = Math.atan2(bRoofH, bRoofW * 0.5);
        const brL = new THREE.BoxGeometry(bSlopeLen, 0.24, bRoofD + 0.9);
        brL.rotateZ(bSlopeAng); brL.translate(bx - (bRoofW * 0.5 + 0.2) * 0.5, bRoofBaseY + bRoofH * 0.5 + 0.08, bz); roofGeos.push(brL);
        const brR = new THREE.BoxGeometry(bSlopeLen, 0.24, bRoofD + 0.9);
        brR.rotateZ(-bSlopeAng); brR.translate(bx + (bRoofW * 0.5 + 0.2) * 0.5, bRoofBaseY + bRoofH * 0.5 + 0.08, bz); roofGeos.push(brR);

        // Tall dark tapering spire + wrought-iron weathervane ("flöjel" ref #3!)
        const bSpire = new THREE.CylinderGeometry(0.05, 0.22, 4.6, 8);
        bSpire.translate(bx, bRoofBaseY + bRoofH + 2.1, bz);
        timberGeos.push(bSpire);
        const vaneRod = new THREE.CylinderGeometry(0.025, 0.025, 1.5, 5);
        vaneRod.translate(bx, bRoofBaseY + bRoofH + 4.9, bz);
        metalGeos.push(vaneRod);
        const vaneFlag = new THREE.BoxGeometry(0.95, 0.32, 0.04);
        vaneFlag.translate(bx + 0.45, bRoofBaseY + bRoofH + 5.2, bz);
        metalGeos.push(vaneFlag);

        // Merge geometry buckets
        const addBucket = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, receive = true) => {
            if (geos.length === 0) return;
            const m = new THREE.Mesh(mergeNormalizedGeos(geos), mat);
            m.castShadow = cast;
            m.receiveShadow = receive;
            churchGroup.add(m);
        };
        // Unified world-space planar UVs on brick walls so brick courses align seamlessly on all facades
        const mergedBrick = mergeNormalizedGeos(brickGeos);
        mergedBrick.computeVertexNormals();
        {
            const pos = mergedBrick.attributes.position;
            const norm = mergedBrick.attributes.normal;
            const uvs = new Float32Array(pos.count * 2);
            for (let i = 0; i < pos.count; i++) {
                const nx = Math.abs(norm.getX(i));
                const horiz = nx > 0.5 ? pos.getZ(i) : pos.getX(i);
                uvs[i * 2] = horiz * 0.48;
                uvs[i * 2 + 1] = pos.getY(i) * 0.48;
            }
            mergedBrick.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        }
        const brickMesh = new THREE.Mesh(mergedBrick, brickMat);
        brickMesh.castShadow = true;
        brickMesh.receiveShadow = true;
        churchGroup.add(brickMesh);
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

        // Built-in "CAFÉ 9:an" sign facing courtyard (+Z only; rear wall sign removed)
        const cafeSignTex = getPoiTextSignTexture('cafe9an', 'CAFÉ 9:an', '#241c18', '#ffbb55', '#b24134', 512, 128, 64);
        const signMat = cafeSignTex
            ? new THREE.MeshStandardMaterial({ map: cafeSignTex, emissive: 0xff9933, emissiveMap: cafeSignTex, emissiveIntensity: 0.4, roughness: 0.4 })
            : new THREE.MeshStandardMaterial({ color: 0xffaa00 });
        const signCourtyard = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.05, 0.22), signMat);
        signCourtyard.position.set(0, 3.85, -0.36);
        group.add(signCourtyard);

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
        const roofMat = MATERIALS.snow || new THREE.MeshStandardMaterial({
            color: 0xe6edf5,
            roughness: 0.88,
            metalness: 0.02,
            userData: { isSharedAsset: true }
        });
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

        // Ridge cap (removed protruding black roof vents!)
        const ridgeCap = new THREE.BoxGeometry(0.45, 0.22, fullD);
        ridgeCap.translate(0, eaveH + ridgeH + 0.22, 0);
        blackGeos.push(ridgeCap);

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

        // Snow-covered canopy roof matching the main snow roof!
        const canopyRoof = new THREE.BoxGeometry(W + 0.75, 0.20, canopyD + 0.12);
        canopyRoof.translate(0, 4.18, canopyZ);
        roofGeos.push(canopyRoof);

        // Dark trim band behind the red fascia
        const canopyTopBand = new THREE.BoxGeometry(W + 0.7, 0.9, canopyD);
        canopyTopBand.translate(0, 3.72, canopyZ + 0.04);
        blackGeos.push(canopyTopBand);

        // Red fascia band with "HJÄRTAT" text across front edge (-Z) — shifted clear of ICA nära box!
        const fasciaFrontMat = tex.fascia
            ? new THREE.MeshStandardMaterial({ map: tex.fascia, emissive: 0x3b080a, emissiveMap: tex.fascia, emissiveIntensity: 0.35, roughness: 0.45 })
            : redMat;
        const fasciaMesh = new THREE.Mesh(new THREE.BoxGeometry(W + 0.72, 0.78, 0.16), fasciaFrontMat);
        fasciaMesh.position.set(0, 3.68, -D / 2 - canopyD - 0.02);
        group.add(fasciaMesh);

        // Raised white projecting box sign "ICA nära" positioned right beside "HJÄRTAT" with clean separation
        const logoMat = tex.logoBox
            ? new THREE.MeshStandardMaterial({ map: tex.logoBox, emissive: 0xffffff, emissiveMap: tex.logoBox, emissiveIntensity: 0.25, roughness: 0.4 })
            : whiteTrimMat;
        const logoBox = new THREE.Mesh(new THREE.BoxGeometry(2.35, 2.05, 0.32), logoMat);
        logoBox.position.set(3.25, 3.85, -D / 2 - canopyD - 0.24);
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

        // Glowing crimson 3D HEART emblem mounted on front gable + red PointLight casting crimson glow!
        const hShape = new THREE.Shape();
        hShape.moveTo(0, -0.58);
        hShape.bezierCurveTo(-0.08, -0.45, -0.68, -0.05, -0.68, 0.32);
        hShape.bezierCurveTo(-0.68, 0.66, -0.34, 0.78, 0, 0.42);
        hShape.bezierCurveTo(0.34, 0.78, 0.68, 0.66, 0.68, 0.32);
        hShape.bezierCurveTo(0.68, -0.05, 0.08, -0.45, 0, -0.58);
        const heartGeo = new THREE.ExtrudeGeometry(hShape, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 2 });
        heartGeo.translate(2.6, 5.05, -D / 2 - 0.32);
        const heartMat = new THREE.MeshStandardMaterial({
            color: 0xff1e2a,
            emissive: 0xff1020,
            emissiveIntensity: 2.2,
            roughness: 0.25,
            metalness: 0.1
        });
        const heartMesh = new THREE.Mesh(heartGeo, heartMat);
        group.add(heartMesh);
        const heartLight = new THREE.PointLight(0xff1a28, 22, 16, 1.5);
        heartLight.position.set(2.6, 5.05, -D / 2 - 1.15);
        heartLight.castShadow = false;
        group.add(heartLight);

        // 7. Projecting black corner sign "Öppet alla dagar 7-21" sticking out from -X wall with TWO metal mounting struts!
        const openMat = tex.openSign
            ? new THREE.MeshStandardMaterial({ map: tex.openSign, emissive: 0xffffff, emissiveMap: tex.openSign, emissiveIntensity: 0.22, roughness: 0.5 })
            : blackMetalMat;
        const openSign = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.55, 0.24), openMat);
        openSign.position.set(-W / 2 - 1.55, 3.65, -D / 2 + 0.15);
        group.add(openSign);
        // Two horizontal steel mounting struts anchoring the projecting sign into the building wall
        for (const sy of [3.12, 4.18]) {
            const strut = new THREE.BoxGeometry(0.95, 0.10, 0.10);
            strut.translate(-W / 2 - 0.45, sy, -D / 2 + 0.15);
            blackGeos.push(strut);
        }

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
        const stairGlassMat = new THREE.MeshStandardMaterial({
            color: 0xb8d4e8,
            emissive: 0x5c4a30,
            emissiveIntensity: 0.16,
            roughness: 0.12,
            metalness: 0.25,
            transparent: true,
            opacity: 0.28,
            depthWrite: false,
            side: THREE.DoubleSide
        });
        const stairInteriorMat = new THREE.MeshStandardMaterial({
            color: 0xf4efe4,
            emissive: 0xffe4b8,
            emissiveIntensity: 0.22,
            roughness: 0.85,
            metalness: 0.02
        });
        const stairLightMat = new THREE.MeshBasicMaterial({ color: 0xfff4d6 });
        const accentRedMat = new THREE.MeshStandardMaterial({ color: 0x9e2b25, roughness: 0.55 });

        const wallGeos: THREE.BufferGeometry[] = [];
        const plinthGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const towerGeos: THREE.BufferGeometry[] = [];
        const metalGeos: THREE.BufferGeometry[] = [];
        const glassGeos: THREE.BufferGeometry[] = [];
        const stairGlassGeos: THREE.BufferGeometry[] = [];
        const stairIntGeos: THREE.BufferGeometry[] = [];
        const stairLightGeos: THREE.BufferGeometry[] = [];
        const redGeos: THREE.BufferGeometry[] = [];

        const W = 40;
        const D = 14;
        const wallH = 7.4;
        const ridgeH = 2.6;

        // Stairwell tower bounds on east (+X) end — main hall & roof stop cleanly flush at tLeft!
        const tW = 8.4;
        const tD = D + 0.4;
        const tH = 10.6;
        const tX = W / 2 - tW * 0.5 + 0.3;
        const tLeft = tX - tW * 0.5;
        const tRight = tX + tW * 0.5;

        // 1. Main long 2-story rectangular hall (stops flush at tLeft so it never fills the glazed stairwell)
        const mainW = tLeft - (-W / 2);
        const mainCenterX = (-W / 2 + tLeft) * 0.5;
        const plinth = new THREE.BoxGeometry(mainW, 0.8, D); plinth.translate(mainCenterX, 0.4, 0); plinthGeos.push(plinth);
        const body = new THREE.BoxGeometry(mainW, wallH, D); body.translate(mainCenterX, 0.8 + wallH * 0.5, 0); wallGeos.push(body);

        // 2. Light grey-silver standing-seam gable roof (ridge along X, stops flush at stairwell wall tLeft!)
        const overX = 0.6;
        const overZ = 0.6;
        const halfD = D / 2 + overZ;
        const angle = Math.atan2(ridgeH, D / 2);
        const slopeLen = Math.hypot(halfD, ridgeH + (overZ / (D / 2)) * ridgeH);
        const roofW = tLeft - (-W / 2 - overX);
        const roofCenterX = (-W / 2 - overX + tLeft) * 0.5;

        const rFront = new THREE.BoxGeometry(roofW, 0.26, slopeLen);
        rFront.rotateX(angle); rFront.translate(roofCenterX, 0.8 + wallH + ridgeH * 0.5 + 0.08, halfD * 0.5); roofGeos.push(rFront);
        const rBack = new THREE.BoxGeometry(roofW, 0.26, slopeLen);
        rBack.rotateX(-angle); rBack.translate(roofCenterX, 0.8 + wallH + ridgeH * 0.5 + 0.08, -halfD * 0.5); roofGeos.push(rBack);

        // Gable triangle on west end (-X) extending cleanly up to tLeft
        const gShape = new THREE.Shape();
        gShape.moveTo(-D / 2, 0); gShape.lineTo(D / 2, 0); gShape.lineTo(0, ridgeH); gShape.closePath();
        const gPrism = new THREE.ExtrudeGeometry(gShape, { depth: mainW, bevelEnabled: false });
        gPrism.rotateY(Math.PI / 2);
        gPrism.translate(-W / 2, 0.8 + wallH, 0);
        wallGeos.push(gPrism);

        // Small terracotta/dark vents on the main silver roof (visible in aerial photo)
        for (const vx of [-16, -2, 8]) {
            const vent = new THREE.BoxGeometry(1.1, 1.0, 1.1);
            vent.translate(vx, 0.8 + wallH + ridgeH * 0.85, vx === -16 ? 0.5 : -0.8);
            towerGeos.push(vent);
        }

        // 3. Glazed white stairwell block on the east end (+X, transparent glass + lit interior staircase, no sign!)
        // Concrete plinth base
        const tPlinth = new THREE.BoxGeometry(tW, 1.3, tD);
        tPlinth.translate(tX, 0.65, 0);
        plinthGeos.push(tPlinth);

        // Upper solid gable/parapet wall above windows (y = 7.6 .. 10.6)
        const tUpperWall = new THREE.BoxGeometry(tW, 3.0, tD);
        tUpperWall.translate(tX, 9.1, 0);
        wallGeos.push(tUpperWall);

        // Hollow outer mid-level floor band (east, south & north — so interior staircase is visible through glass on all 3 sides!)
        const tMidEast = new THREE.BoxGeometry(0.24, 0.44, tD + 0.16);
        tMidEast.translate(tRight - 0.04, 4.9, 0);
        wallGeos.push(tMidEast);
        const tMidSouth = new THREE.BoxGeometry(tW + 0.16, 0.44, 0.24);
        tMidSouth.translate(tX, 4.9, tD * 0.5 - 0.04);
        wallGeos.push(tMidSouth);
        const tMidNorth = new THREE.BoxGeometry(tW + 0.16, 0.44, 0.24);
        tMidNorth.translate(tX, 4.9, -tD * 0.5 + 0.04);
        wallGeos.push(tMidNorth);

        // Hollow white lower spandrel panels under ground-floor glass (east, south & north)
        const tSpandrelEast = new THREE.BoxGeometry(0.22, 1.15, tD + 0.08);
        tSpandrelEast.translate(tRight - 0.05, 1.88, 0);
        wallGeos.push(tSpandrelEast);
        const southSpandrelW = tW - 2.3;
        const tSpandrelSouth = new THREE.BoxGeometry(southSpandrelW, 1.15, 0.22);
        tSpandrelSouth.translate(tRight - southSpandrelW * 0.5 + 0.04, 1.88, tD * 0.5 - 0.05);
        wallGeos.push(tSpandrelSouth);
        const tSpandrelNorth = new THREE.BoxGeometry(tW + 0.08, 1.15, 0.22);
        tSpandrelNorth.translate(tX, 1.88, -tD * 0.5 + 0.05);
        wallGeos.push(tSpandrelNorth);

        // Dark flat roof cap over the stairwell
        const tCap = new THREE.BoxGeometry(tW + 0.45, 0.32, tD + 0.45);
        tCap.translate(tX, tH + 0.16, 0);
        metalGeos.push(tCap);

        // Warm lit interior stairwell surfaces (west wall, ceiling, ground floor — north wall is now transparent glass!)
        const intWest = new THREE.BoxGeometry(0.14, 6.3, tD - 0.4);
        intWest.translate(tLeft + 0.08, 4.45, 0);
        stairIntGeos.push(intWest);
        const intCeiling = new THREE.BoxGeometry(tW - 0.3, 0.14, tD - 0.4);
        intCeiling.translate(tX, 7.56, 0);
        stairIntGeos.push(intCeiling);
        const intFloor = new THREE.BoxGeometry(tW - 0.3, 0.12, tD - 0.4);
        intFloor.translate(tX, 1.34, 0);
        stairIntGeos.push(intFloor);

        // Visible diagonal concrete staircase rising from south-east ground floor up to 2nd-floor landing
        const stairRunZ = 6.4;
        const stairRiseY = 3.55;
        const stairAng = Math.atan2(stairRiseY, stairRunZ);
        const stairLen = Math.hypot(stairRunZ, stairRiseY);
        const stairX = tX + 0.7;
        const stairCenterZ = 1.0;
        const stairBaseY = 1.35;

        const stairStringer = new THREE.BoxGeometry(2.1, 0.28, stairLen);
        stairStringer.rotateX(stairAng);
        stairStringer.translate(stairX, stairBaseY + stairRiseY * 0.5, stairCenterZ);
        stairIntGeos.push(stairStringer);

        // Individual stair treads for realistic silhouette through the transparent glass
        const numSteps = 10;
        for (let s = 0; s < numSteps; s++) {
            const frac = (s + 0.5) / numSteps;
            const sy = stairBaseY + frac * stairRiseY;
            const sz = (stairCenterZ + stairRunZ * 0.5) - frac * stairRunZ;
            const step = new THREE.BoxGeometry(2.05, 0.14, (stairRunZ / numSteps) + 0.12);
            step.translate(stairX, sy + 0.08, sz);
            stairIntGeos.push(step);
        }

        // Sloped steel stair handrail & vertical balusters on the window-facing side
        const stairRailBar = new THREE.BoxGeometry(0.08, 0.08, stairLen);
        stairRailBar.rotateX(stairAng);
        stairRailBar.translate(stairX + 0.98, stairBaseY + stairRiseY * 0.5 + 0.95, stairCenterZ);
        metalGeos.push(stairRailBar);
        for (let b = 0; b <= 4; b++) {
            const frac = b / 4;
            const by = stairBaseY + frac * stairRiseY;
            const bz = (stairCenterZ + stairRunZ * 0.5) - frac * stairRunZ;
            const bal = new THREE.BoxGeometry(0.06, 0.95, 0.06);
            bal.translate(stairX + 0.98, by + 0.48, bz);
            metalGeos.push(bal);
        }

        // Upper 2nd-floor landing & gallery walkway with railing (visible through upper windows!)
        const upperLanding = new THREE.BoxGeometry(tW - 0.5, 0.24, 4.8);
        upperLanding.translate(tX, 4.9, -tD * 0.5 + 2.65);
        stairIntGeos.push(upperLanding);
        const upperGallery = new THREE.BoxGeometry(3.2, 0.24, tD - 5.2);
        upperGallery.translate(tLeft + 1.75, 4.9, 2.2);
        stairIntGeos.push(upperGallery);
        // Upper gallery railing
        const galRail = new THREE.BoxGeometry(0.08, 0.08, tD - 5.2);
        galRail.translate(tLeft + 3.3, 5.85, 2.2);
        metalGeos.push(galRail);
        for (let g = 0; g <= 4; g++) {
            const gz = -2.2 + g * 2.15;
            const gPost = new THREE.BoxGeometry(0.06, 0.95, 0.06);
            gPost.translate(tLeft + 3.3, 5.38, gz);
            metalGeos.push(gPost);
        }

        // Glowing warm ceiling & under-landing interior light fixtures + PointLight
        for (const lz of [-3.2, 2.4]) {
            const ceilLight = new THREE.BoxGeometry(2.6, 0.10, 0.35);
            ceilLight.translate(tX + 0.2, 7.45, lz);
            stairLightGeos.push(ceilLight);
        }
        const lowerLight = new THREE.BoxGeometry(2.2, 0.08, 0.30);
        lowerLight.translate(tX - 0.2, 4.74, -4.0);
        stairLightGeos.push(lowerLight);

        const stairPointLight = new THREE.PointLight(0xffe4b0, 24, 18, 1.5);
        stairPointLight.position.set(tX + 0.6, 5.6, 1.0);
        stairPointLight.castShadow = false;
        group.add(stairPointLight);

        // Transparent glazed curtain walls wrapped around +X (east end), +Z (street side) AND -Z (rear side)
        const eastGlass = new THREE.BoxGeometry(0.10, 5.15, tD - 0.4);
        eastGlass.translate(tRight - 0.04, 5.02, 0);
        stairGlassGeos.push(eastGlass);
        const southGlass = new THREE.BoxGeometry(tW - 0.4, 5.15, 0.10);
        southGlass.translate(tX, 5.02, tD * 0.5 - 0.04);
        stairGlassGeos.push(southGlass);
        const northGlass = new THREE.BoxGeometry(tW - 0.4, 5.15, 0.10);
        northGlass.translate(tX, 5.02, -tD * 0.5 + 0.04);
        stairGlassGeos.push(northGlass);

        // Red-framed window mullions on rear side (-Z) matching the front stairwell facade
        const nZ = -tD * 0.5 - 0.08;
        for (const mx of [tX - tW * 0.5 + 0.3, tX - 1.3, tX + 1.4, tX + tW * 0.5 - 0.3]) {
            const mv = new THREE.BoxGeometry(0.18, 5.3, 0.16);
            mv.translate(mx, 5.0, nZ);
            redGeos.push(mv);
        }
        for (const my of [2.45, 3.7, 5.15, 6.4, 7.6]) {
            const mh = new THREE.BoxGeometry(tW - 0.2, 0.14, 0.16);
            mh.translate(tX, my, nZ);
            redGeos.push(mh);
        }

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
        addBucket(stairIntGeos, stairInteriorMat, false, true);
        addBucket(stairLightGeos, stairLightMat, false, false);
        addBucket(glassGeos, glassMat, false, false);
        addBucket(stairGlassGeos, stairGlassMat, false, false);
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
        // Authentic Swedish Falu-red farmhouse matching reference #3:
        // Wide vertical timber planks aligned all the way up to the gable ridge, crisp white trim & bargeboards,
        // warm ochre/orange double doors & window muntins, enclosed Swedish veranda entry, side garage & fenced kennel!
        const group = new THREE.Group();

        // Shared wide vertical Falu-red timber plank texture (same authentic wood as Den gamla ladan!)
        let farmWoodTex: THREE.CanvasTexture | null = null;
        if (typeof document !== 'undefined') {
            const c = document.createElement('canvas');
            c.width = 512; c.height = 512;
            const ctx = c.getContext('2d');
            if (ctx) {
                let seed = 4073;
                const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
                const numPlanks = 8;
                const pw = 512 / numPlanks;
                for (let p = 0; p < numPlanks; p++) {
                    const px = p * pw;
                    const shade = Math.floor((rng() - 0.5) * 20);
                    ctx.fillStyle = `rgb(${128 + shade},${36 + Math.floor(shade * 0.4)},${29 + Math.floor(shade * 0.3)})`;
                    ctx.fillRect(px, 0, pw, 512);
                    for (let g = 0; g < 10; g++) {
                        const gx = px + 4 + rng() * (pw - 10);
                        ctx.fillStyle = rng() > 0.5 ? 'rgba(42,10,8,0.18)' : 'rgba(175,78,60,0.10)';
                        ctx.fillRect(gx, 0, 1 + rng() * 2.5, 512);
                    }
                    ctx.fillStyle = '#3d100c';
                    ctx.fillRect(px, 0, 4, 512);
                    ctx.fillStyle = 'rgba(190,90,72,0.16)';
                    ctx.fillRect(px + 4, 0, 3, 512);
                }
            }
            farmWoodTex = new THREE.CanvasTexture(c);
            farmWoodTex.colorSpace = THREE.SRGBColorSpace;
            farmWoodTex.wrapS = THREE.RepeatWrapping;
            farmWoodTex.wrapT = THREE.RepeatWrapping;
        }

        const applyPlanarUVs = (geo: THREE.BufferGeometry, scaleU: number, scaleV: number) => {
            const g = geo.index ? geo.toNonIndexed() : geo;
            const pos = g.attributes.position;
            const norm = g.attributes.normal;
            const uvs = new Float32Array(pos.count * 2);
            for (let i = 0; i < pos.count; i++) {
                const nx = Math.abs(norm.getX(i));
                const horiz = nx > 0.5 ? pos.getZ(i) : pos.getX(i);
                uvs[i * 2] = horiz * scaleU;
                uvs[i * 2 + 1] = pos.getY(i) * scaleV;
            }
            g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
            return g;
        };

        const redWoodMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: farmWoodTex || undefined,
            bumpMap: farmWoodTex || undefined,
            bumpScale: 0.16,
            roughness: 0.88,
            userData: { isSharedAsset: true }
        });
        const whiteTrimMat = MATERIALS.plaster;
        const amberDoorMat = new THREE.MeshStandardMaterial({ color: 0xb86b1e, roughness: 0.62, metalness: 0.05, userData: { isSharedAsset: true } }); // Brandgul/orange (ref #3!)
        const plinthMat = MATERIALS.concrete;
        const roofSnowMat = MATERIALS.snow || new THREE.MeshStandardMaterial({ color: 0xdce4ee, roughness: 0.9, userData: { isSharedAsset: true } });
        const darkGlassMat = MATERIALS.windowDark || new THREE.MeshStandardMaterial({ color: 0x10141a, roughness: 0.25, metalness: 0.5, userData: { isSharedAsset: true } });
        const litGlassMat = MATERIALS.windowLit || new THREE.MeshStandardMaterial({ color: 0xfff0c2, emissive: 0xffd27d, emissiveIntensity: 0.6, userData: { isSharedAsset: true } });
        const chimneyBrickMat = new THREE.MeshStandardMaterial({ color: 0x8c422c, roughness: 0.88, userData: { isSharedAsset: true } });
        const woodMat = MATERIALS.wood || MATERIALS.treeTrunk;
        const darkMetal = MATERIALS.blackMetal || MATERIALS.steel;

        const mainW = 15.6;
        const mainD = 11.4;
        const plinthH = 0.65;
        const wallH = 6.2;
        const eaveY = plinthH + wallH; // 6.85
        const roofRise = 3.8;          // Ridge at 10.65
        const mainX = -2.0;

        // 1. Concrete foundation plinth
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(mainW + 0.24, plinthH, mainD + 0.24), plinthMat);
        plinth.position.set(mainX, plinthH * 0.5, 0);
        plinth.receiveShadow = true;
        group.add(plinth);

        // 2. Main 2-story Falu-red vertical wood body + seamless gable triangles up to the ridge!
        const wallGeos: THREE.BufferGeometry[] = [];
        const mainBody = new THREE.BoxGeometry(mainW, wallH, mainD);
        mainBody.translate(mainX, plinthH + wallH * 0.5, 0);
        wallGeos.push(applyPlanarUVs(mainBody, 0.34, 0.25));

        const gShape = new THREE.Shape();
        gShape.moveTo(-mainW * 0.5, 0);
        gShape.lineTo(0, roofRise);
        gShape.lineTo(mainW * 0.5, 0);
        gShape.closePath();
        const gPrism = new THREE.ExtrudeGeometry(gShape, { depth: mainD, bevelEnabled: false });
        gPrism.translate(mainX, eaveY, -mainD * 0.5);
        wallGeos.push(applyPlanarUVs(gPrism, 0.34, 0.25));

        // 3. Attached side garage on the right (+X)
        const gW = 6.4;
        const gD = 8.4;
        const gH = 3.5;
        const gX = mainX + mainW * 0.5 + gW * 0.5 - 0.12;
        const gZ = 0.4;
        const gPlinth = new THREE.BoxGeometry(gW + 0.16, plinthH, gD + 0.16);
        gPlinth.translate(gX, plinthH * 0.5, gZ);
        const gPlinthMesh = new THREE.Mesh(gPlinth, plinthMat);
        gPlinthMesh.receiveShadow = true;
        group.add(gPlinthMesh);

        const gBody = new THREE.BoxGeometry(gW, gH, gD);
        gBody.translate(gX, plinthH + gH * 0.5, gZ);
        wallGeos.push(applyPlanarUVs(gBody, 0.34, 0.25));

        // 4. Enclosed Swedish Veranda Entry ("veranda / farstukvist" matching ref #3!) protruding on front (+Z)
        const vW = 5.4;
        const vD = 2.9;
        const vH = 3.2;
        const vX = mainX + 0.4;
        const vZ = mainD * 0.5 + vD * 0.5 - 0.08;
        const vBody = new THREE.BoxGeometry(vW, vH, vD);
        vBody.translate(vX, plinthH * 0.5 + vH * 0.5, vZ);
        wallGeos.push(applyPlanarUVs(vBody, 0.34, 0.25));

        const wallsMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(wallGeos), redWoodMat);
        wallsMesh.castShadow = true;
        wallsMesh.receiveShadow = true;
        group.add(wallsMesh);

        // 5. Snow-dusted pitched main roof + hipped veranda roof + flat garage roof
        const roofGeos: THREE.BufferGeometry[] = [];
        const trimGeos: THREE.BufferGeometry[] = [];
        const halfW = mainW * 0.5;
        const slopeLen = Math.hypot(halfW + 0.65, roofRise + 0.32);
        const roofAng = Math.atan2(roofRise, halfW);
        const rL = new THREE.BoxGeometry(slopeLen, 0.26, mainD + 1.1);
        rL.rotateZ(roofAng);
        rL.translate(mainX - (halfW + 0.25) * 0.5, eaveY + roofRise * 0.5 + 0.10, 0);
        roofGeos.push(rL);
        const rR = new THREE.BoxGeometry(slopeLen, 0.26, mainD + 1.1);
        rR.rotateZ(-roofAng);
        rR.translate(mainX + (halfW + 0.25) * 0.5, eaveY + roofRise * 0.5 + 0.10, 0);
        roofGeos.push(rR);

        // Garage snow roof + white fascia
        const gRoof = new THREE.BoxGeometry(gW + 0.7, 0.26, gD + 0.7);
        gRoof.translate(gX, plinthH + gH + 0.13, gZ);
        roofGeos.push(gRoof);
        const gFascia = new THREE.BoxGeometry(gW + 0.78, 0.30, gD + 0.78);
        gFascia.translate(gX, plinthH + gH + 0.02, gZ);
        trimGeos.push(gFascia);

        // Hipped veranda roof (ref #3!) + crisp white eaves trim
        const vRoofY = plinthH * 0.5 + vH;
        const vHip = new THREE.ConeGeometry(Math.SQRT1_2, 1.35, 4);
        vHip.rotateY(Math.PI / 4);
        vHip.scale(vW + 0.9, 1.0, vD + 0.85);
        vHip.translate(vX, vRoofY + 0.68, vZ + 0.05);
        roofGeos.push(vHip);
        const vFascia = new THREE.BoxGeometry(vW + 0.95, 0.22, vD + 0.9);
        vFascia.translate(vX, vRoofY + 0.04, vZ + 0.05);
        trimGeos.push(vFascia);

        const roofsMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(roofGeos), roofSnowMat);
        roofsMesh.castShadow = true;
        roofsMesh.receiveShadow = true;
        group.add(roofsMesh);

        // 6. Crisp WHITE corner boards & gable bargeboards ("vita foder och vindskivor")!
        for (const cx of [mainX - halfW, mainX + halfW]) {
            for (const cz of [-mainD * 0.5, mainD * 0.5]) {
                const cBoard = new THREE.BoxGeometry(0.32, wallH + 0.12, 0.32);
                cBoard.translate(cx, plinthH + wallH * 0.5, cz);
                trimGeos.push(cBoard);
            }
        }
        // Veranda white corner trim boards
        for (const vx of [vX - vW * 0.5, vX + vW * 0.5]) {
            const vc = new THREE.BoxGeometry(0.22, vH, 0.22);
            vc.translate(vx, plinthH * 0.5 + vH * 0.5, vZ + vD * 0.5);
            trimGeos.push(vc);
        }
        // White gable bargeboards (vindskivor) front & back
        for (const fz of [-mainD * 0.5 - 0.52, mainD * 0.5 + 0.52]) {
            const fl = new THREE.BoxGeometry(slopeLen, 0.30, 0.14);
            fl.rotateZ(roofAng);
            fl.translate(mainX - (halfW + 0.25) * 0.5, eaveY + roofRise * 0.5 + 0.02, fz);
            trimGeos.push(fl);
            const fr = new THREE.BoxGeometry(slopeLen, 0.30, 0.14);
            fr.rotateZ(-roofAng);
            fr.translate(mainX + (halfW + 0.25) * 0.5, eaveY + roofRise * 0.5 + 0.02, fz);
            trimGeos.push(fr);
        }

        // 7. Brick chimney solidly sunk into the roof slope
        const chY = eaveY + roofRise * 0.56;
        const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.05, 2.7, 1.05), chimneyBrickMat);
        chimney.position.set(mainX + 2.8, chY, -1.6);
        chimney.castShadow = true;
        group.add(chimney);
        const chCap = new THREE.BoxGeometry(1.22, 0.16, 1.22);
        chCap.translate(mainX + 2.8, chY + 1.40, -1.6);
        trimGeos.push(chCap);

        // 8. Windows (white outer casing + AMBER-ORANGE muntins/spröjs!) & AMBER-ORANGE doors!
        const amberGeos: THREE.BufferGeometry[] = [];
        const darkGlassGeos: THREE.BufferGeometry[] = [];
        const litGlassGeos: THREE.BufferGeometry[] = [];

        const addFarmWindow = (wx: number, wy: number, wz: number, rotY: number, ww: number, wh: number, lit: boolean, cols = 2, rows = 2) => {
            const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(wx, wy, wz);
            // Crisp white outer casing ("vita foder")
            const outer = new THREE.BoxGeometry(ww + 0.24, wh + 0.24, 0.14);
            outer.applyMatrix4(m);
            trimGeos.push(outer);
            // Glass pane
            const pane = new THREE.BoxGeometry(ww, wh, 0.18);
            pane.applyMatrix4(m);
            if (lit) litGlassGeos.push(pane); else darkGlassGeos.push(pane);
            // Amber-orange inner sash & muntins ("brandgula/orangea spröjs" ref #3!)
            const sashTop = new THREE.BoxGeometry(ww, 0.08, 0.21); sashTop.translate(0, wh * 0.5 - 0.04, 0); sashTop.applyMatrix4(m); amberGeos.push(sashTop);
            const sashBot = new THREE.BoxGeometry(ww, 0.08, 0.21); sashBot.translate(0, -wh * 0.5 + 0.04, 0); sashBot.applyMatrix4(m); amberGeos.push(sashBot);
            const sashL = new THREE.BoxGeometry(0.08, wh, 0.21); sashL.translate(-ww * 0.5 + 0.04, 0, 0); sashL.applyMatrix4(m); amberGeos.push(sashL);
            const sashR = new THREE.BoxGeometry(0.08, wh, 0.21); sashR.translate(ww * 0.5 - 0.04, 0, 0); sashR.applyMatrix4(m); amberGeos.push(sashR);
            for (let c = 1; c < cols; c++) {
                const mv = new THREE.BoxGeometry(0.065, wh, 0.22);
                mv.translate(-ww * 0.5 + (ww * c) / cols, 0, 0);
                mv.applyMatrix4(m);
                amberGeos.push(mv);
            }
            for (let r = 1; r < rows; r++) {
                const mh = new THREE.BoxGeometry(ww, 0.065, 0.22);
                mh.translate(0, -wh * 0.5 + (wh * r) / rows, 0);
                mh.applyMatrix4(m);
                amberGeos.push(mh);
            }
        };

        // Veranda front (+Z): centered AMBER-ORANGE double French doors with white casing + flanking narrow windows (ref #3!)
        const vFrontZ = vZ + vD * 0.5 + 0.04;
        const vdFrame = new THREE.BoxGeometry(2.35, 2.55, 0.16);
        vdFrame.translate(vX, 1.38, vFrontZ);
        trimGeos.push(vdFrame);
        // Double door lower panels + upper paned glass
        for (const side of [-0.54, 0.54]) {
            const leaf = new THREE.BoxGeometry(1.02, 2.42, 0.20);
            leaf.translate(vX + side, 1.32, vFrontZ + 0.02);
            amberGeos.push(leaf);
            const upperGlass = new THREE.BoxGeometry(0.74, 1.15, 0.22);
            upperGlass.translate(vX + side, 1.78, vFrontZ + 0.03);
            darkGlassGeos.push(upperGlass);
            // Cross muntins on door glass
            const dmV = new THREE.BoxGeometry(0.055, 1.15, 0.24); dmV.translate(vX + side, 1.78, vFrontZ + 0.04); amberGeos.push(dmV);
            const dmH1 = new THREE.BoxGeometry(0.74, 0.055, 0.24); dmH1.translate(vX + side, 1.98, vFrontZ + 0.04); amberGeos.push(dmH1);
            const dmH2 = new THREE.BoxGeometry(0.74, 0.055, 0.24); dmH2.translate(vX + side, 1.58, vFrontZ + 0.04); amberGeos.push(dmH2);
        }
        // Flanking tall narrow veranda windows (ref #3!)
        addFarmWindow(vX - 1.85, 1.75, vFrontZ, 0, 0.82, 1.65, false, 2, 3);
        addFarmWindow(vX + 1.85, 1.75, vFrontZ, 0, 0.82, 1.65, false, 2, 3);
        // Wide multi-pane veranda side windows on left (-X) and right (+X) sides of the porch (ref #3!)
        addFarmWindow(vX - vW * 0.5 - 0.04, 1.75, vZ, -Math.PI / 2, 1.75, 1.65, false, 3, 3);
        addFarmWindow(vX + vW * 0.5 + 0.04, 1.75, vZ, Math.PI / 2, 1.75, 1.65, false, 3, 3);

        // Main house front (+Z) & back (-Z) windows
        const fzFront = mainD * 0.5 + 0.04;
        const fzBack = -mainD * 0.5 - 0.04;
        // Ground floor front (clear of veranda!)
        addFarmWindow(mainX - 5.2, 2.35, fzFront, 0, 1.45, 1.55, true, 2, 2);
        addFarmWindow(mainX + 5.2, 2.35, fzFront, 0, 1.45, 1.55, false, 2, 2);
        // Upper floor front
        for (const wx of [mainX - 5.2, mainX - 1.7, mainX + 1.9, mainX + 5.2]) {
            addFarmWindow(wx, 5.15, fzFront, 0, 1.35, 1.45, wx < mainX, 2, 2);
        }
        // Attic gable windows front & back
        addFarmWindow(mainX, eaveY + 1.65, fzFront, 0, 1.05, 1.15, true, 2, 2);
        addFarmWindow(mainX, eaveY + 1.65, fzBack, Math.PI, 1.05, 1.15, false, 2, 2);
        // Back wall windows
        for (const wx of [mainX - 4.8, mainX, mainX + 4.8]) {
            addFarmWindow(wx, 2.35, fzBack, Math.PI, 1.35, 1.45, false, 2, 2);
            addFarmWindow(wx, 5.15, fzBack, Math.PI, 1.35, 1.45, false, 2, 2);
        }
        // Left (-X) & right (+X) side windows
        for (const wz of [-3.0, 3.0]) {
            addFarmWindow(mainX - halfW - 0.04, 2.35, wz, -Math.PI / 2, 1.3, 1.45, true, 2, 2);
            addFarmWindow(mainX - halfW - 0.04, 5.15, wz, -Math.PI / 2, 1.3, 1.45, false, 2, 2);
            addFarmWindow(mainX + halfW + 0.04, 5.15, wz, Math.PI / 2, 1.3, 1.45, false, 2, 2);
        }

        // Attached garage AMBER-ORANGE door extending ALL THE WAY DOWN TO THE GROUND (y = 0)!
        const gdTotalH = plinthH + 2.35;
        const gdFrame = new THREE.BoxGeometry(4.2, gdTotalH, 0.16);
        gdFrame.translate(gX, gdTotalH * 0.5, gZ + gD * 0.5 + 0.04);
        trimGeos.push(gdFrame);
        const gdPanel = new THREE.BoxGeometry(3.85, gdTotalH - 0.12, 0.22);
        gdPanel.translate(gX, (gdTotalH - 0.12) * 0.5, gZ + gD * 0.5 + 0.06);
        amberGeos.push(gdPanel);

        const trimMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(trimGeos), whiteTrimMat);
        trimMesh.castShadow = true;
        group.add(trimMesh);
        const amberMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(amberGeos), amberDoorMat);
        amberMesh.castShadow = true;
        group.add(amberMesh);
        if (darkGlassGeos.length > 0) group.add(new THREE.Mesh(BufferGeometryUtils.mergeGeometries(darkGlassGeos), darkGlassMat));
        if (litGlassGeos.length > 0) group.add(new THREE.Mesh(BufferGeometryUtils.mergeGeometries(litGlassGeos), litGlassMat));

        // 9. Fenced yard anchored directly against the house's west wall (x = mainX - halfW) + red kennel with full gable!
        const houseWestX = mainX - halfW; // -9.8
        const fenceWestX = houseWestX - 7.6;
        const fenceMidX = (houseWestX + fenceWestX) * 0.5;
        const fenceSpanX = houseWestX - fenceWestX;
        const fenceParts: THREE.BufferGeometry[] = [];
        const penPosts: [number, number][] = [
            [houseWestX, -4.8], [houseWestX, 4.8],
            [fenceMidX, -4.8], [fenceMidX, 4.8],
            [fenceWestX, -4.8], [fenceWestX, 0], [fenceWestX, 4.8]
        ];
        for (let i = 0; i < penPosts.length; i++) {
            const p = new THREE.BoxGeometry(0.18, 1.55, 0.18);
            p.translate(penPosts[i][0], 0.77, penPosts[i][1]);
            fenceParts.push(p);
        }
        const railN1 = new THREE.BoxGeometry(fenceSpanX, 0.10, 0.10); railN1.translate(fenceMidX, 1.25, -4.8); fenceParts.push(railN1);
        const railN2 = new THREE.BoxGeometry(fenceSpanX, 0.10, 0.10); railN2.translate(fenceMidX, 0.55, -4.8); fenceParts.push(railN2);
        const railS1 = new THREE.BoxGeometry(fenceSpanX, 0.10, 0.10); railS1.translate(fenceMidX, 1.25, 4.8); fenceParts.push(railS1);
        const railS2 = new THREE.BoxGeometry(fenceSpanX, 0.10, 0.10); railS2.translate(fenceMidX, 0.55, 4.8); fenceParts.push(railS2);
        const railW1 = new THREE.BoxGeometry(0.10, 0.10, 9.8); railW1.translate(fenceWestX, 1.25, 0); fenceParts.push(railW1);
        const railW2 = new THREE.BoxGeometry(0.10, 0.10, 9.8); railW2.translate(fenceWestX, 0.55, 0); fenceParts.push(railW2);
        const ramp = new THREE.BoxGeometry(0.68, 0.08, 1.6);
        ramp.rotateX(0.28);
        ramp.translate(fenceMidX - 0.6, 0.30, -0.8);
        fenceParts.push(ramp);
        const fenceMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(fenceParts), woodMat);
        fenceMesh.castShadow = true;
        fenceMesh.receiveShadow = true;
        group.add(fenceMesh);

        const kX = fenceMidX - 0.6;
        const kennelBody = new THREE.Mesh(applyPlanarUVs(new THREE.BoxGeometry(2.6, 1.55, 2.2), 0.34, 0.25), redWoodMat);
        kennelBody.position.set(kX, 0.85, -2.5);
        kennelBody.castShadow = true;
        group.add(kennelBody);
        const kGableShape = new THREE.Shape();
        kGableShape.moveTo(-1.3, 0); kGableShape.lineTo(0, 0.68); kGableShape.lineTo(1.3, 0); kGableShape.closePath();
        const kGableGeo = new THREE.ExtrudeGeometry(kGableShape, { depth: 2.2, bevelEnabled: false });
        kGableGeo.translate(kX, 1.62, -3.6);
        group.add(new THREE.Mesh(applyPlanarUVs(kGableGeo, 0.34, 0.25), redWoodMat));
        const kennelDoor = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.82, 0.12), darkMetal);
        kennelDoor.position.set(kX, 0.62, -1.38);
        group.add(kennelDoor);
        const kRoofL = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 2.6), roofSnowMat);
        kRoofL.position.set(kX - 0.72, 1.98, -2.5); kRoofL.rotation.z = 0.44; kRoofL.castShadow = true; group.add(kRoofL);
        const kRoofR = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.14, 2.6), roofSnowMat);
        kRoofR.position.set(kX + 0.72, 1.98, -2.5); kRoofR.rotation.z = -0.44; kRoofR.castShadow = true; group.add(kRoofR);

        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(22, 8, 13) },
            { type: ColliderType.BOX, size: new THREE.Vector3(3.0, 2.2, 2.6), offset: new THREE.Vector3(kX, 0, -2.5) }
        ];
        // Actively burning farmhouse roof (seated directly on the sloped roof tiles, not above the chimney!)
        group.userData.effects = [{ type: EffectType.FIRE, smoke: true, intensity: 85, distance: 40, onRoof: false, offset: new THREE.Vector3(-0.6, 6.2, 0), area: new THREE.Vector3(10.5, 0.8, 7.5) }];
        return group;
    },

    createEggFarm: () => {
        // Long single-story industrial poultry & egg hall — white sheet-metal facade, roof skylights & 2 BLACK silos with ladders!
        const group = new THREE.Group();

        const sheetWhiteMat = new THREE.MeshStandardMaterial({ color: 0xeaf0f6, roughness: 0.52, metalness: 0.22, userData: { isSharedAsset: true } });
        const sheetTrimMat = new THREE.MeshStandardMaterial({ color: 0xbac4cf, roughness: 0.48, metalness: 0.35, userData: { isSharedAsset: true } });
        const blackSiloMat = new THREE.MeshStandardMaterial({ color: 0x20242a, roughness: 0.52, metalness: 0.58, userData: { isSharedAsset: true } });
        const roofMetalMat = new THREE.MeshStandardMaterial({ color: 0xdce4ee, roughness: 0.58, metalness: 0.18, userData: { isSharedAsset: true } });
        const skylightMat = new THREE.MeshStandardMaterial({ color: 0x5c85a6, emissive: 0x1d354a, emissiveIntensity: 0.45, roughness: 0.18, metalness: 0.65, userData: { isSharedAsset: true } });
        const concreteMat = MATERIALS.concrete;
        const metalMat = MATERIALS.steel || MATERIALS.blackMetal;
        const woodMat = MATERIALS.wood || MATERIALS.treeTrunk;

        const hallW = 36;
        const hallH = 4.8;
        const hallD = 12;

        // 1. Concrete foundation plinth
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(hallW + 0.4, 0.55, hallD + 0.4), concreteMat);
        plinth.position.set(0, 0.275, 0);
        plinth.receiveShadow = true;
        group.add(plinth);

        // 2. Main elongated single-story white sheet-metal hall body
        const body = new THREE.Mesh(new THREE.BoxGeometry(hallW, hallH, hallD), sheetWhiteMat);
        body.position.set(0, 0.55 + hallH * 0.5, 0);
        body.castShadow = true;
        body.receiveShadow = true;
        group.add(body);

        // Subtle vertical corrugated sheet-metal ribs along front & back walls
        const ribGeos: THREE.BufferGeometry[] = [];
        for (let rx = -hallW * 0.5 + 1.5; rx <= hallW * 0.5 - 1.5; rx += 3.0) {
            const rF = new THREE.BoxGeometry(0.14, hallH, 0.10);
            rF.translate(rx, 0.55 + hallH * 0.5, hallD * 0.5 + 0.04);
            ribGeos.push(rF);
            const rB = new THREE.BoxGeometry(0.14, hallH, 0.10);
            rB.translate(rx, 0.55 + hallH * 0.5, -hallD * 0.5 - 0.04);
            ribGeos.push(rB);
        }
        const kickF = new THREE.BoxGeometry(hallW + 0.08, 0.75, 0.08);
        kickF.translate(0, 0.92, hallD * 0.5 + 0.03);
        ribGeos.push(kickF);
        const ribMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(ribGeos), sheetTrimMat);
        ribMesh.receiveShadow = true;
        group.add(ribMesh);

        // 3. Low-pitched gable metal roof
        const roofRise = 2.4;
        const roofShape = new THREE.Shape();
        roofShape.moveTo(-hallD * 0.5 - 0.5, 0);
        roofShape.lineTo(0, roofRise);
        roofShape.lineTo(hallD * 0.5 + 0.5, 0);
        roofShape.closePath();
        const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: hallW + 0.8, bevelEnabled: false });
        roofGeo.rotateY(Math.PI / 2);
        roofGeo.translate(-(hallW + 0.8) * 0.5, 0.55 + hallH, 0);
        const roofMesh = new THREE.Mesh(roofGeo, roofMetalMat);
        roofMesh.castShadow = true;
        roofMesh.receiveShadow = true;
        group.add(roofMesh);

        // 4. Roof skylights ("takfönster") along both roof slopes
        const skyGeos: THREE.BufferGeometry[] = [];
        const slopeAng = Math.atan2(roofRise, hallD * 0.5 + 0.5);
        for (let sx = -13; sx <= 13; sx += 5.2) {
            for (const side of [-1, 1]) {
                const pane = new THREE.BoxGeometry(3.4, 0.14, 1.85);
                pane.rotateX(side * slopeAng);
                pane.translate(sx, 0.55 + hallH + roofRise * 0.52 + 0.08, side * (hallD * 0.24));
                skyGeos.push(pane);
            }
        }
        const skyMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(skyGeos), skylightMat);
        group.add(skyMesh);

        // 5. Industrial loading bay roll-up door + side exhaust fans + roof ridge vents
        const metalParts: THREE.BufferGeometry[] = [];
        const rollDoor = new THREE.BoxGeometry(5.2, 3.6, 0.18);
        rollDoor.translate(0, 2.35, hallD * 0.5 + 0.08);
        metalParts.push(rollDoor);
        for (let r = 0; r < 6; r++) {
            const slat = new THREE.BoxGeometry(5.3, 0.07, 0.26);
            slat.translate(0, 0.9 + r * 0.58, hallD * 0.5 + 0.10);
            metalParts.push(slat);
        }
        for (const fx of [-12.5, -7.5, 7.5, 12.5]) {
            const fanBox = new THREE.BoxGeometry(1.5, 1.5, 0.22);
            fanBox.translate(fx, 2.6, hallD * 0.5 + 0.10);
            metalParts.push(fanBox);
        }
        for (let v = -12; v <= 12; v += 8) {
            const vent = new THREE.CylinderGeometry(0.45, 0.55, 0.9, 8);
            vent.translate(v, 0.55 + hallH + roofRise + 0.35, 0);
            metalParts.push(vent);
        }
        const metalDetails = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(metalParts), metalMat);
        metalDetails.castShadow = true;
        metalDetails.receiveShadow = true;
        group.add(metalDetails);

        const dock = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.42, 2.4), concreteMat);
        dock.position.set(0, 0.21, hallD * 0.5 + 1.2);
        dock.receiveShadow = true;
        group.add(dock);

        // 6. TWO BLACK steel grain/feed silos standing side-by-side on east end (+X), with steel climbing LADDERS!
        const siloParts: THREE.BufferGeometry[] = [];
        const ladderParts: THREE.BufferGeometry[] = [];
        for (const sz of [-2.8, 2.8]) {
            const sx = hallW * 0.5 + 3.2;
            const cyl = new THREE.CylinderGeometry(2.1, 2.1, 6.2, 12);
            cyl.translate(sx, 5.2, sz);
            siloParts.push(cyl);
            const coneTop = new THREE.ConeGeometry(2.2, 1.6, 12);
            coneTop.translate(sx, 9.1, sz);
            siloParts.push(coneTop);
            const hopperBot = new THREE.ConeGeometry(2.1, 1.8, 12);
            hopperBot.rotateX(Math.PI);
            hopperBot.translate(sx, 1.2, sz);
            siloParts.push(hopperBot);
            for (const [lx, lz] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]]) {
                const leg = new THREE.CylinderGeometry(0.10, 0.12, 2.4, 6);
                leg.translate(sx + lx, 1.2, sz + lz);
                siloParts.push(leg);
            }
            const pipe = new THREE.CylinderGeometry(0.16, 0.16, 3.2, 6);
            pipe.rotateZ(Math.PI / 2 - 0.35);
            pipe.translate(sx - 1.7, 2.2, sz);
            siloParts.push(pipe);

            // Steel ladder climbing up the outer (+X) side of each silo from ground to top rim!
            const ladX = sx + 2.22;
            for (const rz of [-0.26, 0.26]) {
                const rail = new THREE.CylinderGeometry(0.035, 0.035, 8.3, 5);
                rail.translate(ladX, 4.15, sz + rz);
                ladderParts.push(rail);
            }
            for (let ry = 0.5; ry <= 8.1; ry += 0.52) {
                const rung = new THREE.CylinderGeometry(0.025, 0.025, 0.52, 5);
                rung.rotateX(Math.PI / 2);
                rung.translate(ladX, ry, sz);
                ladderParts.push(rung);
            }
        }
        const silosMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(siloParts), blackSiloMat);
        silosMesh.castShadow = true;
        silosMesh.receiveShadow = true;
        group.add(silosMesh);

        const siloLaddersMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(ladderParts), sheetTrimMat);
        siloLaddersMesh.castShadow = true;
        group.add(siloLaddersMesh);

        // 7. Stacked wooden egg crates beside the loading dock
        const woodParts: THREE.BufferGeometry[] = [];
        const crateCoords: [number, number, number][] = [[-4.4, 0.42, 7.2], [-3.5, 0.42, 7.4], [-4.0, 1.15, 7.3], [4.2, 0.42, 7.1]];
        for (let i = 0; i < crateCoords.length; i++) {
            const cr = new THREE.BoxGeometry(0.82, 0.72, 0.82);
            cr.translate(crateCoords[i][0], crateCoords[i][1], crateCoords[i][2]);
            woodParts.push(cr);
        }
        const woodMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(woodParts), woodMat);
        woodMesh.castShadow = true;
        woodMesh.receiveShadow = true;
        group.add(woodMesh);

        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(hallW, 6.5, hallD) },
            { type: ColliderType.SPHERE, radius: 2.3, offset: new THREE.Vector3(hallW * 0.5 + 3.2, 0, -2.8) },
            { type: ColliderType.SPHERE, radius: 2.3, offset: new THREE.Vector3(hallW * 0.5 + 3.2, 0, 2.8) }
        ];
        return group;
    },

    createBarn: () => {
        // Grand weathered Swedish timber barn — lower authentic proportions (20x34m, eave 7.4m),
        // crisp natural fieldstone cobblestone base, wide vertical timber planks aligned seamlessly up to the ridge,
        // 4 rusted vertical bars per ground window, OPEN hayloft hatch + hanging hay bale, silo with ladder & 2 water tanks!
        const group = new THREE.Group();

        const barnW = 20;
        const barnD = 34;
        const stoneH = 3.2;
        const upperH = 4.2;            // Slightly lower authentic ladugård height!
        const eaveY = stoneH + upperH; // 7.4
        const roofRise = 4.6;          // Ridge at 12.0

        // 1. Dedicated crisp Swedish natural fieldstone / cobblestone texture ("natursten/kullersten" ref #4)
        let fieldstoneTex: THREE.CanvasTexture | null = null;
        if (typeof document !== 'undefined') {
            const c = document.createElement('canvas');
            c.width = 512; c.height = 256;
            const ctx = c.getContext('2d');
            if (ctx) {
                // Bright pale-grey lime mortar background
                ctx.fillStyle = '#c4c2ba';
                ctx.fillRect(0, 0, 512, 256);
                let seed = 8291;
                const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
                const palette = ['#7b746d', '#8e857a', '#646260', '#9a8c7b', '#56595c', '#a39788', '#736c66'];
                const rows = 4;
                const rowH = 256 / rows;
                for (let r = 0; r < rows; r++) {
                    let x = -(r % 2) * 32;
                    while (x < 520) {
                        const sw = 44 + rng() * 44;
                        const sh = rowH - 8 + (rng() - 0.5) * 6;
                        const sy = r * rowH + 4 + (rng() - 0.5) * 3;
                        const col = palette[Math.floor(rng() * palette.length)];
                        ctx.fillStyle = col;
                        ctx.beginPath();
                        ctx.moveTo(x + 6, sy + 2);
                        ctx.lineTo(x + sw - 7, sy + 1 + rng() * 4);
                        ctx.lineTo(x + sw - 2, sy + sh * 0.45);
                        ctx.lineTo(x + sw - 5, sy + sh - 2);
                        ctx.lineTo(x + 8, sy + sh - 1 - rng() * 3);
                        ctx.lineTo(x + 2, sy + sh * 0.52);
                        ctx.closePath();
                        ctx.fill();
                        // Subtle stone highlight & shadow facet
                        ctx.strokeStyle = 'rgba(40,36,32,0.45)';
                        ctx.lineWidth = 2;
                        ctx.stroke();
                        x += sw + 6;
                    }
                }
            }
            fieldstoneTex = new THREE.CanvasTexture(c);
            fieldstoneTex.colorSpace = THREE.SRGBColorSpace;
            fieldstoneTex.wrapS = THREE.RepeatWrapping;
            fieldstoneTex.wrapT = THREE.RepeatWrapping;
        }
        const stoneMat = new THREE.MeshStandardMaterial({
            map: fieldstoneTex || undefined,
            bumpMap: fieldstoneTex || undefined,
            bumpScale: 0.28,
            color: 0xffffff,
            roughness: 0.94,
            metalness: 0.02,
            userData: { isSharedAsset: true }
        });

        // 2. Wide weathered Swedish timber plank texture (real wood boards with grain & seams, NOT thin corrugated metal!)
        let barnWoodTex: THREE.CanvasTexture | null = null;
        if (typeof document !== 'undefined') {
            const c = document.createElement('canvas');
            c.width = 512; c.height = 512;
            const ctx = c.getContext('2d');
            if (ctx) {
                let seed = 4073;
                const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
                const numPlanks = 8; // 8 wide wooden boards per tile (64px each!)
                const pw = 512 / numPlanks;
                for (let p = 0; p < numPlanks; p++) {
                    const px = p * pw;
                    const shade = Math.floor((rng() - 0.5) * 20);
                    ctx.fillStyle = `rgb(${124 + shade},${37 + Math.floor(shade * 0.4)},${30 + Math.floor(shade * 0.3)})`;
                    ctx.fillRect(px, 0, pw, 512);
                    // Vertical organic wood grain lines
                    for (let g = 0; g < 10; g++) {
                        const gx = px + 4 + rng() * (pw - 10);
                        ctx.fillStyle = rng() > 0.5 ? 'rgba(42,10,8,0.18)' : 'rgba(175,78,60,0.10)';
                        ctx.fillRect(gx, 0, 1 + rng() * 2.5, 512);
                    }
                    // Wide board bevel / dark shadow gap between planks
                    ctx.fillStyle = '#3d100c';
                    ctx.fillRect(px, 0, 4, 512);
                    ctx.fillStyle = 'rgba(190,90,72,0.16)';
                    ctx.fillRect(px + 4, 0, 3, 512);
                }
            }
            barnWoodTex = new THREE.CanvasTexture(c);
            barnWoodTex.colorSpace = THREE.SRGBColorSpace;
            barnWoodTex.wrapS = THREE.RepeatWrapping;
            barnWoodTex.wrapT = THREE.RepeatWrapping;
        }
        const redTimberMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: barnWoodTex || undefined,
            bumpMap: barnWoodTex || undefined,
            bumpScale: 0.16,
            roughness: 0.90,
            userData: { isSharedAsset: true }
        });

        // Helper: apply world-space planar UVs so stonework & wide vertical planks NEVER stretch and align 100% into the gable peak!
        const applyPlanarUVs = (geo: THREE.BufferGeometry, scaleU: number, scaleV: number) => {
            const g = geo.index ? geo.toNonIndexed() : geo;
            const pos = g.attributes.position;
            const norm = g.attributes.normal;
            const uvs = new Float32Array(pos.count * 2);
            for (let i = 0; i < pos.count; i++) {
                const nx = Math.abs(norm.getX(i));
                const x = pos.getX(i);
                const y = pos.getY(i);
                const z = pos.getZ(i);
                const horiz = nx > 0.5 ? z : x;
                uvs[i * 2] = horiz * scaleU;
                uvs[i * 2 + 1] = y * scaleV;
            }
            g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
            return g;
        };

        const doorWoodMat = MATERIALS.camp_darkerWood || new THREE.MeshStandardMaterial({ color: 0x4b2f1d, roughness: 0.9, userData: { isSharedAsset: true } });
        const rustMat = new THREE.MeshStandardMaterial({ color: 0x6b3a24, roughness: 0.82, metalness: 0.55, userData: { isSharedAsset: true } });
        const steelMat = MATERIALS.steel || MATERIALS.blackMetal;
        const darkGlassMat = MATERIALS.windowDark || new THREE.MeshStandardMaterial({ color: 0x10141a, roughness: 0.25, metalness: 0.5, userData: { isSharedAsset: true } });
        const darkInteriorMat = new THREE.MeshStandardMaterial({ color: 0x090a0c, roughness: 1.0, userData: { isSharedAsset: true } });
        const hayMat = new THREE.MeshStandardMaterial({ color: 0xc9a349, roughness: 0.95, userData: { isSharedAsset: true } });
        const roofSnowMat = MATERIALS.snow || new THREE.MeshStandardMaterial({ color: 0xdce4ee, roughness: 0.9, userData: { isSharedAsset: true } });
        const trimMat = MATERIALS.plaster;
        const tankMat = new THREE.MeshStandardMaterial({ color: 0x475c6c, roughness: 0.45, metalness: 0.45, userData: { isSharedAsset: true } });

        // 1. Full ground-floor cobblestone masonry base (world-space UVs -> crisp unstretched fieldstones!)
        const stoneGeo = applyPlanarUVs(new THREE.BoxGeometry(barnW + 0.2, stoneH, barnD + 0.2), 0.16, 0.31);
        const stoneBase = new THREE.Mesh(stoneGeo, stoneMat);
        stoneBase.position.set(0, stoneH * 0.5, 0);
        stoneBase.castShadow = true;
        stoneBase.receiveShadow = true;
        group.add(stoneBase);

        // 2. Upper Falu-red wide vertical timber planks (world-space UVs -> wall & gable planks align 100% seamlessly!)
        const upperGeoRaw = new THREE.BoxGeometry(barnW, upperH, barnD);
        upperGeoRaw.translate(0, stoneH + upperH * 0.5, 0);
        const upperBody = new THREE.Mesh(applyPlanarUVs(upperGeoRaw, 0.32, 0.25), redTimberMat);
        upperBody.castShadow = true;
        upperBody.receiveShadow = true;
        group.add(upperBody);

        const gableShape = new THREE.Shape();
        gableShape.moveTo(-barnW * 0.5, 0);
        gableShape.lineTo(0, roofRise);
        gableShape.lineTo(barnW * 0.5, 0);
        gableShape.closePath();
        const gableGeoRaw = new THREE.ExtrudeGeometry(gableShape, { depth: barnD, bevelEnabled: false });
        gableGeoRaw.translate(0, eaveY, -barnD * 0.5);
        const gableMesh = new THREE.Mesh(applyPlanarUVs(gableGeoRaw, 0.32, 0.25), redTimberMat);
        gableMesh.castShadow = true;
        gableMesh.receiveShadow = true;
        group.add(gableMesh);

        // 3. Snow-dusted pitched barn roof
        const halfW = barnW * 0.5;
        const slopeLen = Math.hypot(halfW + 0.85, roofRise + 0.35);
        const roofAng = Math.atan2(roofRise, halfW);
        const roofL = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.28, barnD + 1.4), roofSnowMat);
        roofL.position.set(-(halfW + 0.35) * 0.5, eaveY + roofRise * 0.5 + 0.12, 0);
        roofL.rotation.z = roofAng;
        roofL.castShadow = true;
        roofL.receiveShadow = true;
        group.add(roofL);

        const roofR = new THREE.Mesh(new THREE.BoxGeometry(slopeLen, 0.28, barnD + 1.4), roofSnowMat);
        roofR.position.set((halfW + 0.35) * 0.5, eaveY + roofRise * 0.5 + 0.12, 0);
        roofR.rotation.z = -roofAng;
        roofR.castShadow = true;
        roofR.receiveShadow = true;
        group.add(roofR);

        // 3b. Crisp WHITE Swedish corner trim boards & gable bargeboards ("vita foderbrädor / knutbrädor")!
        const trimBoardGeos: THREE.BufferGeometry[] = [];
        for (const cx of [-halfW, halfW]) {
            for (const cz of [-barnD * 0.5, barnD * 0.5]) {
                const corner = new THREE.BoxGeometry(0.42, upperH + 0.12, 0.42);
                corner.translate(cx, stoneH + upperH * 0.5, cz);
                trimBoardGeos.push(corner);
            }
        }
        for (const fz of [-barnD * 0.5 - 0.68, barnD * 0.5 + 0.68]) {
            const fl = new THREE.BoxGeometry(slopeLen, 0.34, 0.16);
            fl.rotateZ(roofAng);
            fl.translate(-(halfW + 0.35) * 0.5, eaveY + roofRise * 0.5 + 0.02, fz);
            trimBoardGeos.push(fl);
            const fr = new THREE.BoxGeometry(slopeLen, 0.34, 0.16);
            fr.rotateZ(-roofAng);
            fr.translate((halfW + 0.35) * 0.5, eaveY + roofRise * 0.5 + 0.02, fz);
            trimBoardGeos.push(fr);
        }
        const beltF = new THREE.BoxGeometry(barnW + 0.36, 0.20, 0.22); beltF.translate(0, stoneH, barnD * 0.5 + 0.06); trimBoardGeos.push(beltF);
        const beltB = new THREE.BoxGeometry(barnW + 0.36, 0.20, 0.22); beltB.translate(0, stoneH, -barnD * 0.5 - 0.06); trimBoardGeos.push(beltB);
        const beltL = new THREE.BoxGeometry(0.22, 0.20, barnD + 0.36); beltL.translate(-halfW - 0.06, stoneH, 0); trimBoardGeos.push(beltL);
        const beltR = new THREE.BoxGeometry(0.22, 0.20, barnD + 0.36); beltR.translate(halfW + 0.06, stoneH, 0); trimBoardGeos.push(beltR);
        const barnTrimMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(trimBoardGeos), trimMat);
        barnTrimMesh.castShadow = true;
        group.add(barnTrimMesh);

        // 4. Flush double sliding timber barn doors meeting cleanly in the center & hanging from steel track!
        const doorZ = barnD * 0.5 + 0.18;
        const doorH = 5.0;
        const doorW = 3.4;
        const doorParts: THREE.BufferGeometry[] = [];
        const leftDoor = new THREE.BoxGeometry(doorW, doorH, 0.22);
        leftDoor.translate(-doorW * 0.5 - 0.03, doorH * 0.5 + 0.05, doorZ);
        doorParts.push(leftDoor);
        const rightDoor = new THREE.BoxGeometry(doorW, doorH, 0.22);
        rightDoor.translate(doorW * 0.5 + 0.03, doorH * 0.5 + 0.05, doorZ);
        doorParts.push(rightDoor);

        // OPEN hayloft hatch ("öppen trälucka" ref #6): wooden frame, sill ledge, and shutter swung wide OPEN to the left!
        const hatchY = eaveY + 1.55;
        const hatchZ = barnD * 0.5 + 0.08;
        const hatchSill = new THREE.BoxGeometry(2.7, 0.22, 0.45);
        hatchSill.translate(0, hatchY - 1.15, hatchZ + 0.16);
        doorParts.push(hatchSill);
        // Swung-open wooden shutter hinged at left edge (x = -1.2), rotating OUTWARD (+Z) into clear view!
        const openShutter = new THREE.BoxGeometry(2.2, 2.2, 0.18);
        openShutter.translate(1.1, 0, 0);  // hinge at left edge x=0, board extends along +X
        openShutter.rotateY(-2.05);        // swings OUTWARD (+Z) and left (-X) ~117° open!
        openShutter.translate(-1.2, hatchY, hatchZ + 0.10);
        doorParts.push(openShutter);

        // Protruding heavy timber hoist beam right above the open hayloft hatch
        const hoistBeam = new THREE.BoxGeometry(0.36, 0.36, 3.2);
        hoistBeam.translate(0, eaveY + 3.25, barnD * 0.5 + 1.4);
        doorParts.push(hoistBeam);

        const doorsMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(doorParts), doorWoodMat);
        doorsMesh.castShadow = true;
        doorsMesh.receiveShadow = true;
        group.add(doorsMesh);

        // Dark recessed hayloft doorway interior behind the open shutter
        const hatchOpening = new THREE.Mesh(new THREE.BoxGeometry(2.35, 2.2, 0.20), darkInteriorMat);
        hatchOpening.position.set(0, hatchY, hatchZ - 0.01);
        group.add(hatchOpening);

        // White X-braces flush on the sliding doors
        const braceParts: THREE.BufferGeometry[] = [];
        for (const cx of [-doorW * 0.5 - 0.03, doorW * 0.5 + 0.03]) {
            const b1 = new THREE.BoxGeometry(0.18, 5.0, 0.08);
            b1.rotateZ(0.56);
            b1.translate(cx, doorH * 0.5 + 0.05, doorZ + 0.12);
            braceParts.push(b1);
            const b2 = new THREE.BoxGeometry(0.18, 5.0, 0.08);
            b2.rotateZ(-0.56);
            b2.translate(cx, doorH * 0.5 + 0.05, doorZ + 0.12);
            braceParts.push(b2);
        }
        const bracesMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(braceParts), trimMat);
        group.add(bracesMesh);

        // Overhead steel sliding track + 4 hanging roller straps + iron hoist chain
        const trackParts: THREE.BufferGeometry[] = [];
        const rail = new THREE.BoxGeometry(11.6, 0.22, 0.24);
        rail.translate(0, doorH + 0.24, doorZ);
        trackParts.push(rail);
        for (const hx of [-2.8, -0.7, 0.7, 2.8]) {
            const hanger = new THREE.BoxGeometry(0.18, 0.72, 0.28);
            hanger.translate(hx, doorH + 0.02, doorZ + 0.03);
            trackParts.push(hanger);
        }
        for (let ci = 0; ci < 8; ci++) {
            const link = new THREE.TorusGeometry(0.10, 0.035, 5, 8);
            if (ci & 1) link.rotateY(Math.PI / 2);
            link.translate(0, eaveY + 3.05 - ci * 0.24, barnD * 0.5 + 2.65);
            trackParts.push(link);
        }
        const trackMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(trackParts), rustMat);
        trackMesh.castShadow = true;
        group.add(trackMesh);

        // Hanging hay bale suspended from the hoist chain right in front of the open hatch!
        const hangingBale = new THREE.Mesh(new THREE.BoxGeometry(1.55, 1.05, 1.15), hayMat);
        hangingBale.position.set(0, eaveY + 0.80, barnD * 0.5 + 2.65);
        hangingBale.rotation.y = 0.22;
        hangingBale.castShadow = true;
        group.add(hangingBale);

        // 5. Ground-floor small high-mounted barn windows (y = 2.45) with 4 SYMMETRICAL RUSTED VERTICAL IRON BARS!
        const winGlassGeos: THREE.BufferGeometry[] = [];
        const winBarGeos: THREE.BufferGeometry[] = [];
        const barOffsets = [-0.46, -0.155, 0.155, 0.46];
        for (const side of [-1, 1]) {
            for (let wz = -12; wz <= 12; wz += 6) {
                const wx = side * (barnW * 0.5 + 0.12);
                const glass = new THREE.BoxGeometry(0.10, 0.92, 1.45);
                glass.translate(wx, 2.45, wz);
                winGlassGeos.push(glass);
                for (let bi = 0; bi < barOffsets.length; bi++) {
                    const bar = new THREE.CylinderGeometry(0.032, 0.032, 0.96, 5);
                    bar.translate(wx + side * 0.06, 2.45, wz + barOffsets[bi]);
                    winBarGeos.push(bar);
                }
            }
        }
        for (const fx of [-6.8, 6.8]) {
            const glass = new THREE.BoxGeometry(1.45, 0.92, 0.10);
            glass.translate(fx, 2.45, barnD * 0.5 + 0.12);
            winGlassGeos.push(glass);
            for (let bi = 0; bi < barOffsets.length; bi++) {
                const bar = new THREE.CylinderGeometry(0.032, 0.032, 0.96, 5);
                bar.translate(fx + barOffsets[bi], 2.45, barnD * 0.5 + 0.18);
                winBarGeos.push(bar);
            }
        }
        const winGlassMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(winGlassGeos), darkGlassMat);
        group.add(winGlassMesh);
        const winBarMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(winBarGeos), rustMat);
        group.add(winBarMesh);

        // 6. Round upper window on the BACK gable (-Z) with NO muntins!
        const roundWinFrame = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.12, 8, 18), rustMat);
        roundWinFrame.position.set(0, eaveY + 1.85, -barnD * 0.5 - 0.08);
        group.add(roundWinFrame);
        const roundWinGlass = new THREE.Mesh(new THREE.CircleGeometry(0.95, 18), darkGlassMat);
        roundWinGlass.rotation.y = Math.PI;
        roundWinGlass.position.set(0, eaveY + 1.85, -barnD * 0.5 - 0.06);
        group.add(roundWinGlass);

        // 7. Tall farm SILO on LEFT side (-X) with vertical steel CLIMBING LADDER + TWO WATER TANKS beside it!
        const siloParts: THREE.BufferGeometry[] = [];
        const siloX = -barnW * 0.5 - 3.6;
        const siloZ = -5.5;
        const siloBody = new THREE.CylinderGeometry(2.8, 2.8, 10.6, 14);
        siloBody.translate(siloX, 5.3, siloZ);
        siloParts.push(siloBody);
        const siloCap = new THREE.ConeGeometry(2.95, 2.2, 14);
        siloCap.translate(siloX, 11.7, siloZ);
        siloParts.push(siloCap);
        // Steel climbing ladder up the outer (-X) face of the silo
        const sLadX = siloX - 2.92;
        for (const rz of [-0.28, 0.28]) {
            const rail = new THREE.CylinderGeometry(0.04, 0.04, 10.5, 5);
            rail.translate(sLadX, 5.25, siloZ + rz);
            siloParts.push(rail);
        }
        for (let ry = 0.5; ry <= 10.3; ry += 0.55) {
            const rung = new THREE.CylinderGeometry(0.028, 0.028, 0.56, 5);
            rung.rotateX(Math.PI / 2);
            rung.translate(sLadX, ry, siloZ);
            siloParts.push(rung);
        }
        const siloMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(siloParts), steelMat);
        siloMesh.castShadow = true;
        siloMesh.receiveShadow = true;
        group.add(siloMesh);

        // Two cylindrical farm WATER TANKS ("vattenbehållare") standing right beside the silo!
        const tankGeos: THREE.BufferGeometry[] = [];
        for (const tz of [0.2, 3.0]) {
            const tx = siloX + 0.4;
            const tankCyl = new THREE.CylinderGeometry(1.15, 1.15, 2.45, 12);
            tankCyl.translate(tx, 1.28, tz);
            tankGeos.push(tankCyl);
            const tankRim = new THREE.TorusGeometry(1.16, 0.06, 6, 12);
            tankRim.rotateX(Math.PI / 2);
            tankRim.translate(tx, 2.48, tz);
            tankGeos.push(tankRim);
            const tankCap = new THREE.CylinderGeometry(0.28, 0.28, 0.18, 8);
            tankCap.translate(tx, 2.58, tz);
            tankGeos.push(tankCap);
        }
        const tanksMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(tankGeos), tankMat);
        tanksMesh.castShadow = true;
        tanksMesh.receiveShadow = true;
        group.add(tanksMesh);

        // 8. Stacked golden HAY BALES along the right side (+X) of the barn
        const baleGeos: THREE.BufferGeometry[] = [];
        const balePositions: Array<[number, number, number, number]> = [
            [barnW * 0.5 + 1.8, 0.95, 6.0, 0.15],
            [barnW * 0.5 + 1.9, 0.95, 3.6, -0.10],
            [barnW * 0.5 + 1.8, 0.95, 1.2, 0.25],
            [barnW * 0.5 + 1.9, 0.95, -1.2, -0.05],
            [barnW * 0.5 + 3.9, 0.95, 4.8, 0.4],
            [barnW * 0.5 + 3.9, 0.95, 2.3, -0.2],
            [barnW * 0.5 + 2.6, 2.65, 4.8, 0.08],
            [barnW * 0.5 + 2.6, 2.65, 2.4, -0.18]
        ];
        for (let i = 0; i < balePositions.length; i++) {
            const [bx, by, bz, ry] = balePositions[i];
            const bale = new THREE.CylinderGeometry(0.95, 0.95, 1.75, 12);
            bale.rotateZ(Math.PI / 2);
            bale.rotateY(ry);
            bale.translate(bx, by, bz);
            baleGeos.push(bale);
        }
        const balesMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(baleGeos), hayMat);
        balesMesh.castShadow = true;
        balesMesh.receiveShadow = true;
        group.add(balesMesh);

        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(barnW, 11, barnD) },
            { type: ColliderType.SPHERE, radius: 3.1, offset: new THREE.Vector3(siloX, 0, siloZ) }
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

        // Overturned train carriage lying on its side diagonally into the tunnel mouth (undercarriage visible!)
        const trainGroup = new THREE.Group();
        const trainBodyMat = new THREE.MeshStandardMaterial({ color: 0x3b4d5c, roughness: 0.65, metalness: 0.35, userData: { isSharedAsset: true } });
        const trainStripeMat = new THREE.MeshStandardMaterial({ color: 0x8b2c26, roughness: 0.6, userData: { isSharedAsset: true } });
        const underMat = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.72, metalness: 0.55, userData: { isSharedAsset: true } });
        const steelMat = MATERIALS.steel || underMat;

        // Main carriage shell (13.5m long, 3.3m wide, 3.2m tall)
        const carHull = new THREE.Mesh(new THREE.BoxGeometry(3.3, 3.1, 13.5), trainBodyMat);
        carHull.position.set(0, 2.35, 0);
        carHull.castShadow = true;
        carHull.receiveShadow = true;
        trainGroup.add(carHull);

        // Red/rust livery stripe along carriage sides
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.36, 0.55, 13.55), trainStripeMat);
        stripe.position.set(0, 1.95, 0);
        trainGroup.add(stripe);

        // Rounded train roof
        const roof = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.65, 13.5, 10, 1, false, 0, Math.PI), underMat);
        roof.rotation.z = Math.PI / 2;
        roof.rotation.y = Math.PI / 2;
        roof.scale.set(1, 0.38, 1);
        roof.position.set(0, 3.9, 0);
        trainGroup.add(roof);

        // Dark windows along both sides
        const winMat = MATERIALS.windowDark || underMat;
        for (let w = -4.8; w <= 4.8; w += 2.4) {
            const win = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.95, 1.55), winMat);
            win.position.set(0, 2.85, w);
            trainGroup.add(win);
        }

        // Detailed exposed undercarriage (chassis beams, twin wheel bogies, 8 steel wheels, air brake tanks, buffers!)
        const underParts: THREE.BufferGeometry[] = [];
        const frameMain = new THREE.BoxGeometry(2.9, 0.42, 13.6);
        frameMain.translate(0, 0.65, 0);
        underParts.push(frameMain);
        for (const sideX of [-1.15, 1.15]) {
            const iBeam = new THREE.BoxGeometry(0.18, 0.34, 13.2);
            iBeam.translate(sideX, 0.36, 0);
            underParts.push(iBeam);
        }
        // Compressed-air tanks & battery box under center belly
        const airTank1 = new THREE.CylinderGeometry(0.32, 0.32, 2.2, 8);
        airTank1.rotateX(Math.PI / 2);
        airTank1.translate(-0.55, 0.25, 0.4);
        underParts.push(airTank1);
        const airTank2 = new THREE.CylinderGeometry(0.26, 0.26, 1.8, 8);
        airTank2.rotateX(Math.PI / 2);
        airTank2.translate(0.55, 0.28, -0.5);
        underParts.push(airTank2);
        const battBox = new THREE.BoxGeometry(1.1, 0.42, 1.5);
        battBox.translate(0.2, 0.25, 1.9);
        underParts.push(battBox);

        // Twin wheel bogies (front & rear) with axles & 8 flanged wheels
        for (const bogieZ of [-4.2, 4.2]) {
            const bogieFrame = new THREE.BoxGeometry(2.3, 0.28, 2.6);
            bogieFrame.translate(0, 0.28, bogieZ);
            underParts.push(bogieFrame);
            for (const axleOff of [-0.85, 0.85]) {
                const axle = new THREE.CylinderGeometry(0.09, 0.09, 2.1, 6);
                axle.rotateZ(Math.PI / 2);
                axle.translate(0, 0.08, bogieZ + axleOff);
                underParts.push(axle);
                for (const wheelX of [-0.88, 0.88]) {
                    const wheel = new THREE.CylinderGeometry(0.46, 0.46, 0.16, 12);
                    wheel.rotateZ(Math.PI / 2);
                    wheel.translate(wheelX, 0.08, bogieZ + axleOff);
                    underParts.push(wheel);
                }
            }
        }
        // End buffers
        for (const bz of [-6.95, 6.95]) {
            for (const bx of [-0.9, 0.9]) {
                const buf = new THREE.CylinderGeometry(0.18, 0.14, 0.45, 8);
                buf.rotateX(Math.PI / 2);
                buf.translate(bx, 0.72, bz);
                underParts.push(buf);
            }
        }
        const underMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(underParts), steelMat);
        underMesh.castShadow = true;
        underMesh.receiveShadow = true;
        trainGroup.add(underMesh);

        // Position train lying on its side diagonally into the tunnel mouth (-Z) so the undercarriage faces out!
        trainGroup.position.set(1.2, 1.65, -13.2);
        trainGroup.rotation.set(0.06, 0.42, -Math.PI * 0.48);
        tunnelGroup.add(trainGroup);

        // Collapsed rockslide boulders — firmly grounded on the trackbed floor & leaning against the overturned train (ZERO floating rocks!)
        const rubbleGeos: THREE.BufferGeometry[] = [];
        const rubbleSpecs: Array<[number, number, number, number, number, number, number]> = [
            // Heavy base boulders embedded firmly on the gravel floor (ry ≈ sy * 0.58)
            [-3.4, 1.05, -10.8, 2.4, 1.8, 2.2, -0.4],
            [3.2, 1.00, -10.2, 2.3, 1.7, 2.1, 0.35],
            [0.2, 0.95, -9.2, 2.1, 1.6, 1.9, 0.6],
            // Grounded boulders leaning directly against the overturned train's undercarriage & roof sides
            [2.4, 0.85, -12.6, 1.55, 1.35, 1.45, 0.7],
            [-3.2, 0.78, -13.4, 1.45, 1.25, 1.35, -0.5],
            // Upper rocks resting directly ON TOP of the grounded pile & the train hull (y ≈ 2.25..2.45)
            [-1.6, 2.15, -10.4, 1.35, 1.05, 1.25, 0.45],
            [1.6, 2.20, -11.4, 1.20, 0.95, 1.15, 0.25],
            // Spilled smaller rocks grounded near the portal mouth
            [-4.2, 0.52, -14.8, 1.25, 0.85, 1.15, 0.7],
            [3.8, 0.55, -14.2, 1.30, 0.90, 1.20, -0.6],
            [-2.4, 0.42, -16.2, 0.95, 0.68, 0.90, -0.3]
        ];
        for (let i = 0; i < rubbleSpecs.length; i++) {
            const [rx, ry, rz, sx, sy, sz, rotY] = rubbleSpecs[i];
            const rg = new THREE.DodecahedronGeometry(1.0, 0);
            rg.scale(sx, sy, sz);
            rg.rotateY(rotY);
            rg.translate(rx, ry, rz);
            rubbleGeos.push(rg);
        }

        // Scattered spilled cargo & medical supply crates south of the overturned train (ready for Skill Station interaction!)
        const crateWoodMat = MATERIALS.wood || new THREE.MeshStandardMaterial({ color: 0x7c5a3a, roughness: 0.88, userData: { isSharedAsset: true } });
        const medWhiteMat = new THREE.MeshStandardMaterial({ color: 0xe6ecf2, roughness: 0.65, userData: { isSharedAsset: true } });
        const medRedMat = new THREE.MeshStandardMaterial({ color: 0xc82323, roughness: 0.5, userData: { isSharedAsset: true } });
        const spilledCrates: Array<[number, number, number, number, number, boolean]> = [
            [-2.6, 0.45, -18.8, 1.15, 0.35, false],
            [-1.1, 0.42, -19.6, 0.95, -0.55, true],
            [0.6, 0.48, -18.4, 1.25, 0.20, false],
            [2.1, 0.42, -19.9, 0.95, 0.85, true],
            [3.4, 0.46, -18.2, 1.10, -0.25, false],
            [-0.2, 1.18, -18.7, 0.82, 0.62, true]
        ];
        for (let c = 0; c < spilledCrates.length; c++) {
            const [cx, cy, cz, sz, rot, isMed] = spilledCrates[c];
            const box = new THREE.Mesh(new THREE.BoxGeometry(sz, sz * 0.82, sz * 0.95), isMed ? medWhiteMat : crateWoodMat);
            box.position.set(cx, cy, cz);
            box.rotation.y = rot;
            box.castShadow = true;
            box.receiveShadow = true;
            if (isMed) {
                const crossA = new THREE.Mesh(new THREE.BoxGeometry(sz * 0.48, 0.04, sz * 0.14), medRedMat);
                crossA.position.y = sz * 0.42;
                box.add(crossA);
                const crossB = new THREE.Mesh(new THREE.BoxGeometry(sz * 0.14, 0.04, sz * 0.48), medRedMat);
                crossB.position.y = sz * 0.42;
                box.add(crossB);
            }
            tunnelGroup.add(box);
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

        // Materials: Wide vertical Falu-red wood planks aligned seamlessly all the way up to every gable ridge!
        let smuWoodTex: THREE.CanvasTexture | null = null;
        if (typeof document !== 'undefined') {
            const c = document.createElement('canvas');
            c.width = 512; c.height = 512;
            const ctx = c.getContext('2d');
            if (ctx) {
                let seed = 4073;
                const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
                const numPlanks = 8;
                const pw = 512 / numPlanks;
                for (let p = 0; p < numPlanks; p++) {
                    const px = p * pw;
                    const shade = Math.floor((rng() - 0.5) * 18);
                    ctx.fillStyle = `rgb(${176 + shade},${48 + Math.floor(shade * 0.4)},${38 + Math.floor(shade * 0.3)})`;
                    ctx.fillRect(px, 0, pw, 512);
                    for (let g = 0; g < 8; g++) {
                        const gx = px + 4 + rng() * (pw - 10);
                        ctx.fillStyle = rng() > 0.5 ? 'rgba(60,14,10,0.16)' : 'rgba(220,95,75,0.10)';
                        ctx.fillRect(gx, 0, 1 + rng() * 2.5, 512);
                    }
                    ctx.fillStyle = '#5c140e';
                    ctx.fillRect(px, 0, 4, 512);
                }
            }
            smuWoodTex = new THREE.CanvasTexture(c);
            smuWoodTex.colorSpace = THREE.SRGBColorSpace;
            smuWoodTex.wrapS = THREE.RepeatWrapping;
            smuWoodTex.wrapT = THREE.RepeatWrapping;
        }
        const wallMat = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: smuWoodTex || undefined,
            bumpMap: smuWoodTex || undefined,
            bumpScale: 0.14,
            roughness: 0.88,
            userData: { isSharedAsset: true }
        });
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
        const uhW = 30;
        const uhWallH = 8.2;
        const uhD = 18;
        const uhCenterZ = -13;
        const uhRidgeH = 2.8;

        const upperHall = new THREE.BoxGeometry(uhW, uhWallH, uhD);
        upperHall.translate(0, uhWallH * 0.5, uhCenterZ);
        redGeos.push(upperHall);

        // Triangular gable prism along X so east/west gable ends extend cleanly up to the ridge with aligned vertical planks!
        const uhGableShape = new THREE.Shape();
        uhGableShape.moveTo(-uhD / 2, 0);
        uhGableShape.lineTo(uhD / 2, 0);
        uhGableShape.lineTo(0, uhRidgeH);
        uhGableShape.closePath();
        const uhGable = new THREE.ExtrudeGeometry(uhGableShape, { depth: uhW, bevelEnabled: false });
        uhGable.rotateY(Math.PI / 2);
        uhGable.translate(-uhW / 2, uhWallH, uhCenterZ);
        redGeos.push(uhGable);

        // Exact non-crossing pitched roof slabs meeting flush at the ridge (z = uhCenterZ)
        const uhOverZ = 0.7;
        const uhOverX = 0.7;
        const uhHalfD = uhD / 2 + uhOverZ;
        const uhAngle = Math.atan2(uhRidgeH, uhD / 2);
        const uhSlopeLen = uhHalfD / Math.cos(uhAngle);
        const uhMidY = uhWallH + uhRidgeH * 0.5 - (uhOverZ / (uhD / 2)) * uhRidgeH * 0.5 + 0.14;
        const uhFullW = uhW + uhOverX * 2;

        const uhRoofF = new THREE.BoxGeometry(uhFullW, 0.30, uhSlopeLen);
        uhRoofF.rotateX(uhAngle);
        uhRoofF.translate(0, uhMidY, uhCenterZ + uhHalfD * 0.5);
        roofGeos.push(uhRoofF);

        const uhRoofB = new THREE.BoxGeometry(uhFullW, 0.30, uhSlopeLen);
        uhRoofB.rotateX(-uhAngle);
        uhRoofB.translate(0, uhMidY, uhCenterZ - uhHalfD * 0.5);
        roofGeos.push(uhRoofB);

        // Clean moss-green ridge cap along X sealing the apex
        const uhRidgeCap = new THREE.BoxGeometry(uhFullW, 0.20, 0.34);
        uhRidgeCap.translate(0, uhWallH + uhRidgeH + 0.22, uhCenterZ);
        roofGeos.push(uhRidgeCap);

        // White gable fascia boards on east (+X) and west (-X) gable ends
        for (const fx of [-uhW / 2 - uhOverX + 0.1, uhW / 2 + uhOverX - 0.1]) {
            const ff = new THREE.BoxGeometry(0.18, 0.36, uhSlopeLen);
            ff.rotateX(uhAngle);
            ff.translate(fx, uhMidY - 0.04, uhCenterZ + uhHalfD * 0.5);
            trimGeos.push(ff);
            const fb = new THREE.BoxGeometry(0.18, 0.36, uhSlopeLen);
            fb.rotateX(-uhAngle);
            fb.translate(fx, uhMidY - 0.04, uhCenterZ - uhHalfD * 0.5);
            trimGeos.push(fb);
        }

        // Iconic row of 4 diamond clerestory windows on the raised hall front face!
        for (const dx of [-7.8, -2.6, 2.6, 7.8]) addDiamondWindow(dx, 7.1, -3.96, 0.92);

        // Black rear service door on the back wall (-Z), ~2m from the left side (+X when viewing back)
        const rearDoorX = uhW / 2 - 2.0;
        const rearDoorZ = uhCenterZ - uhD / 2;
        const rearDoorFrame = new THREE.BoxGeometry(1.48, 2.58, 0.16);
        rearDoorFrame.translate(rearDoorX, 1.32, rearDoorZ - 0.04);
        trimGeos.push(rearDoorFrame);
        const rearDoor = new THREE.Mesh(new THREE.BoxGeometry(1.22, 2.40, 0.18), lampPostMat);
        rearDoor.position.set(rearDoorX, 1.24, rearDoorZ - 0.08);
        rearDoor.castShadow = true;
        group.add(rearDoor);
        const rearDoorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.10), trimMat);
        rearDoorHandle.position.set(rearDoorX - 0.42, 1.18, rearDoorZ - 0.19);
        group.add(rearDoorHandle);
        const rearDoorStep = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.14, 0.75), stoneMat);
        rearDoorStep.position.set(rearDoorX, 0.07, rearDoorZ - 0.38);
        rearDoorStep.receiveShadow = true;
        group.add(rearDoorStep);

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

        const mergedRed = mergeNormalized(redGeos);
        mergedRed.computeVertexNormals();
        // Apply unified world-space planar UVs so vertical timber planks align 100% seamlessly up into every gable ridge!
        {
            const pos = mergedRed.attributes.position;
            const norm = mergedRed.attributes.normal;
            const uvs = new Float32Array(pos.count * 2);
            for (let i = 0; i < pos.count; i++) {
                const nx = Math.abs(norm.getX(i));
                const horiz = nx > 0.5 ? pos.getZ(i) : pos.getX(i);
                uvs[i * 2] = horiz * 0.34;
                uvs[i * 2 + 1] = pos.getY(i) * 0.25;
            }
            mergedRed.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        }
        const redMesh = new THREE.Mesh(mergedRed, wallMat);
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
    },

    /**
     * SECTOR 3 POI — Magnetic Scrapyard Crane ("Magnetisk Lyftkran") + Workshop Shack ("Byscha")
     * Inspired by real blue steel lattice jib cranes & scrap mountains:
     * - Towering blue lattice mast, elevated glazed operator cab, angled jib boom & pulley sheaves
     * - Hanging heavy circular electromagnet swaying over a massive jagged scrap-metal mountain
     * - Adjacent weathered "byscha" workshop cabin with glowing work lamp, weapon upgrade workbench,
     *   tool pegboard, red tool chest & welding gas bottles
     */
    createScrapCrane: () => {
        const group = new THREE.Group();

        const craneBlueMat = new THREE.MeshStandardMaterial({ color: 0x26547c, roughness: 0.55, metalness: 0.58, userData: { isSharedAsset: true } });
        const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.58, metalness: 0.72, userData: { isSharedAsset: true } });
        const rustMetalMat = new THREE.MeshStandardMaterial({ color: 0x6b3a24, roughness: 0.82, metalness: 0.42, userData: { isSharedAsset: true } });
        const concreteMat = MATERIALS.concrete || new THREE.MeshStandardMaterial({ color: 0x686c72, roughness: 0.92, userData: { isSharedAsset: true } });
        const glassMat = new THREE.MeshStandardMaterial({ color: 0x8cc0d8, roughness: 0.15, metalness: 0.65, transparent: true, opacity: 0.72, userData: { isSharedAsset: true } });
        const magnetRedMat = new THREE.MeshStandardMaterial({ color: 0xb82824, roughness: 0.48, metalness: 0.6, userData: { isSharedAsset: true } });
        const woodMat = MATERIALS.wood || new THREE.MeshStandardMaterial({ color: 0x6e4f34, roughness: 0.88, userData: { isSharedAsset: true } });
        const warmLampMat = new THREE.MeshBasicMaterial({ color: 0xffe4a0, userData: { isSharedAsset: true } });

        // 1. Concrete crane foundation pedestal (centered at x = 6, z = 0)
        const craneX = 6.0;
        const pedestal = new THREE.Mesh(new THREE.BoxGeometry(5.2, 1.2, 5.2), concreteMat);
        pedestal.position.set(craneX, 0.6, 0);
        pedestal.castShadow = true;
        pedestal.receiveShadow = true;
        group.add(pedestal);

        // 2. Blue steel lattice crane tower mast (height 15m)
        const blueParts: THREE.BufferGeometry[] = [];
        const addBeam = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, thick: number) => {
            const dx = x2 - x1, dy = y2 - y1, dz = z2 - z1;
            const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
            const g = new THREE.BoxGeometry(thick, len, thick);
            const midX = (x1 + x2) * 0.5, midY = (y1 + y2) * 0.5, midZ = (z1 + z2) * 0.5;
            const dir = new THREE.Vector3(dx, dy, dz).normalize();
            const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
            g.applyQuaternion(q);
            g.translate(midX, midY, midZ);
            blueParts.push(g);
        };

        const mastCorners = [[-1.5, -1.5], [1.5, -1.5], [1.5, 1.5], [-1.5, 1.5]];
        const topCorners = [[-0.95, -0.95], [0.95, -0.95], [0.95, 0.95], [-0.95, 0.95]];
        for (let i = 0; i < 4; i++) {
            addBeam(craneX + mastCorners[i][0], 1.2, mastCorners[i][1], craneX + topCorners[i][0], 14.5, topCorners[i][1], 0.26);
        }
        // Horizontal rings & X-bracing up the tower
        for (let lvl = 0; lvl < 5; lvl++) {
            const t0 = lvl / 5, t1 = (lvl + 1) / 5;
            const y0 = 1.2 + t0 * 13.3, y1 = 1.2 + t1 * 13.3;
            const r0 = 1.5 - t0 * 0.55, r1 = 1.5 - t1 * 0.55;
            const ring0 = [[-r0, -r0], [r0, -r0], [r0, r0], [-r0, r0]];
            const ring1 = [[-r1, -r1], [r1, -r1], [r1, r1], [-r1, r1]];
            for (let s = 0; s < 4; s++) {
                const n = (s + 1) % 4;
                addBeam(craneX + ring0[s][0], y0, ring0[s][1], craneX + ring0[n][0], y0, ring0[n][1], 0.14);
                addBeam(craneX + ring0[s][0], y0, ring0[s][1], craneX + ring1[n][0], y1, ring1[n][1], 0.10);
            }
        }

        // Slewing turntable & angled lattice jib boom reaching west (-X) over the scrap mountain!
        const boomStartY = 10.6;
        const boomTipX = craneX - 15.5;
        const boomTipY = 18.8;
        const boomW = 0.72;
        // 4 main boom chords
        addBeam(craneX - 0.8, boomStartY, -boomW, boomTipX, boomTipY, -0.35, 0.20);
        addBeam(craneX - 0.8, boomStartY, boomW, boomTipX, boomTipY, 0.35, 0.20);
        addBeam(craneX - 0.8, boomStartY + 1.4, -boomW, boomTipX, boomTipY + 0.75, -0.35, 0.18);
        addBeam(craneX - 0.8, boomStartY + 1.4, boomW, boomTipX, boomTipY + 0.75, 0.35, 0.18);
        // Lattice ribs along boom
        for (let b = 0; b < 8; b++) {
            const u0 = b / 8, u1 = (b + 1) / 8;
            const bx0 = (craneX - 0.8) + (boomTipX - (craneX - 0.8)) * u0;
            const by0 = boomStartY + (boomTipY - boomStartY) * u0;
            const bx1 = (craneX - 0.8) + (boomTipX - (craneX - 0.8)) * u1;
            const by1 = boomStartY + (boomTipY - boomStartY) * u1;
            const bw0 = boomW + (0.35 - boomW) * u0;
            const bh0 = 1.4 - u0 * 0.65;
            addBeam(bx0, by0, -bw0, bx0, by0 + bh0, -bw0, 0.09);
            addBeam(bx0, by0, bw0, bx0, by0 + bh0, bw0, 0.09);
            addBeam(bx0, by0, -bw0, bx1, by1 + bh0, -bw0, 0.08);
            addBeam(bx0, by0, bw0, bx1, by1 + bh0, bw0, 0.08);
        }
        // Top A-frame apex + tension stay cables to boom tip
        addBeam(craneX, 14.5, -0.8, craneX, 19.2, 0, 0.22);
        addBeam(craneX, 14.5, 0.8, craneX, 19.2, 0, 0.22);
        addBeam(craneX, 19.2, 0, boomTipX, boomTipY + 0.75, 0, 0.07);
        addBeam(craneX, 19.2, 0, craneX + 4.4, 11.4, 0, 0.08);

        const blueLattice = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(blueParts), craneBlueMat);
        blueLattice.castShadow = true;
        blueLattice.receiveShadow = true;
        group.add(blueLattice);

        // Elevated glazed blue operator cab + counterweight box
        const cabBody = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.6, 2.2), craneBlueMat);
        cabBody.position.set(craneX - 1.7, 10.8, 0);
        cabBody.castShadow = true;
        group.add(cabBody);
        const cabWindow = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.5, 2.26), glassMat);
        cabWindow.position.set(craneX - 2.45, 11.0, 0);
        group.add(cabWindow);
        const counterWeight = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.0, 2.8), concreteMat);
        counterWeight.position.set(craneX + 3.4, 10.6, 0);
        counterWeight.castShadow = true;
        group.add(counterWeight);

        // 3. Dangling steel cable + heavy circular Electromagnet hovering over the scrap heap!
        const magnetPivot = new THREE.Group();
        magnetPivot.position.set(boomTipX, boomTipY, 0);
        const pulley = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.25, 12), darkSteelMat);
        pulley.rotation.x = Math.PI / 2;
        magnetPivot.add(pulley);

        const cableLen = 10.2;
        const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, cableLen, 6), darkSteelMat);
        cable.position.y = -cableLen * 0.5;
        magnetPivot.add(cable);

        // 3-chain magnet sling + heavy red/black circular electromagnet disc
        const magY = -cableLen - 0.85;
        for (let c = 0; c < 3; c++) {
            const a = (c / 3) * Math.PI * 2;
            const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.35, 5), darkSteelMat);
            chain.position.set(Math.cos(a) * 0.55, -cableLen - 0.35, Math.sin(a) * 0.55);
            chain.rotation.z = Math.cos(a) * 0.45;
            chain.rotation.x = -Math.sin(a) * 0.45;
            magnetPivot.add(chain);
        }
        const magnetDisc = new THREE.Mesh(new THREE.CylinderGeometry(1.55, 1.65, 0.62, 16), magnetRedMat);
        magnetDisc.position.y = magY;
        magnetDisc.castShadow = true;
        magnetPivot.add(magnetDisc);
        const magnetCoil = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.20, 0.68, 14), darkSteelMat);
        magnetCoil.position.y = magY - 0.04;
        magnetPivot.add(magnetCoil);
        // Clinging crushed scrap metal stuck to the underside of the magnet!
        const clungPanel = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.35, 1.1), rustMetalMat);
        clungPanel.position.set(0.15, magY - 0.52, -0.1);
        clungPanel.rotation.set(0.12, 0.4, -0.15);
        magnetPivot.add(clungPanel);
        group.add(magnetPivot);
        group.userData.swayPivot = magnetPivot;

        // 4. Authentic jagged Scrap Metal Pile directly beneath the magnet (NO giant smooth blob!)
        // Layered crushed car shells, twisted steel I-beams, rusted sheet panels, pipes & old rims!
        const scrapCenter = new THREE.Vector3(boomTipX, 0, 0);
        const scrapColors = [0x4c525a, 0x7c3624, 0x8b95a0, 0x2c4b6e, 0x8f2424, 0x26292e];
        const scrapMats = scrapColors.map(c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.72, metalness: 0.58, flatShading: true, userData: { isSharedAsset: true } }));
        const scrapBuckets: THREE.BufferGeometry[][] = scrapMats.map(() => []);

        // Base layer: 6 crushed/flattened car wrecks & heavy chassis frames piled into a rough pyramid
        const crushedWrecks: Array<[number, number, number, number, number, number, number, number]> = [
            // [ox, oy, oz, w, h, d, rotY, matIdx]
            [-1.4, 0.55, -0.8, 3.6, 1.05, 1.85, 0.35, 3],
            [1.6, 0.52, 0.7, 3.4, 0.98, 1.75, -0.55, 4],
            [0.2, 0.48, -1.9, 3.2, 0.92, 1.65, 1.25, 0],
            [-1.8, 0.46, 1.5, 3.0, 0.88, 1.60, 0.95, 1],
            [0.3, 1.35, -0.2, 3.1, 0.95, 1.65, -0.22, 2],
            [-0.4, 2.05, 0.3, 2.4, 0.78, 1.45, 0.65, 1]
        ];
        for (let i = 0; i < crushedWrecks.length; i++) {
            const [ox, oy, oz, w, h, d, ry, mi] = crushedWrecks[i];
            const box = new THREE.BoxGeometry(w, h, d);
            box.rotateX((i % 2 === 0 ? 1 : -1) * 0.14);
            box.rotateZ((i % 3 - 1) * 0.12);
            box.rotateY(ry);
            box.translate(scrapCenter.x + ox, oy, scrapCenter.z + oz);
            scrapBuckets[mi].push(box);
        }

        // Protruding twisted steel girders / I-beams, bent sheet-metal doors & rusted pipes
        for (let s = 0; s < 28; s++) {
            const ang = (s / 28) * Math.PI * 2 + (s % 4) * 0.35;
            const rad = 0.8 + (s % 5) * 0.85;
            const py = Math.max(0.28, (3.4 - rad) * 0.68 + (s % 3) * 0.25);
            let g: THREE.BufferGeometry;
            if (s % 4 === 0) {
                // Bent steel beam / girder sticking out at an angle
                g = new THREE.BoxGeometry(2.6 + (s % 3) * 0.6, 0.18, 0.24);
            } else if (s % 4 === 1) {
                // Crushed car hood / sheet metal panel
                g = new THREE.BoxGeometry(1.75, 0.10, 1.25);
            } else if (s % 4 === 2) {
                // Steel pipe / exhaust axle
                g = new THREE.CylinderGeometry(0.11, 0.11, 2.4, 6);
                g.rotateZ(Math.PI / 2);
            } else {
                // Bent wheel rim / brake drum
                g = new THREE.TorusGeometry(0.36, 0.11, 5, 10);
            }
            g.rotateX(((s * 17) % 10) * 0.24 - 1.1);
            g.rotateY(ang + s * 0.4);
            g.rotateZ(((s * 13) % 9) * 0.18 - 0.8);
            g.translate(scrapCenter.x + Math.cos(ang) * rad, py, scrapCenter.z + Math.sin(ang) * rad);
            scrapBuckets[s % scrapMats.length].push(g);
        }

        for (let mi = 0; mi < scrapBuckets.length; mi++) {
            if (scrapBuckets[mi].length === 0) continue;
            const merged = BufferGeometryUtils.mergeGeometries(
                scrapBuckets[mi].map(g => (g.index ? g.toNonIndexed() : g)),
                false
            );
            const m = new THREE.Mesh(merged, scrapMats[mi]);
            m.castShadow = true;
            m.receiveShadow = true;
            group.add(m);
        }

        // 5. Adjacent "Byscha" (Workshop Cabin with Weapon Upgrade Workbench!) at x = 6.0, z = 7.2
        const byscha = new THREE.Group();
        byscha.position.set(craneX, 0, 7.2);
        const byschaWallMat = new THREE.MeshStandardMaterial({ color: 0x3b444d, roughness: 0.78, metalness: 0.35, userData: { isSharedAsset: true } });
        const toolRedMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.45, metalness: 0.5, userData: { isSharedAsset: true } });

        // Floor, back wall, side walls, sloped roof (open front doorway +Z so player sees workbench & tools inside!)
        const bFloor = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.22, 4.4), concreteMat);
        bFloor.position.y = 0.11;
        bFloor.receiveShadow = true;
        byscha.add(bFloor);
        const bBack = new THREE.Mesh(new THREE.BoxGeometry(6.4, 3.0, 0.18), byschaWallMat);
        bBack.position.set(0, 1.6, -2.1);
        bBack.castShadow = true;
        byscha.add(bBack);
        for (const sx of [-3.1, 3.1]) {
            const bSide = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.0, 4.4), byschaWallMat);
            bSide.position.set(sx, 1.6, 0);
            bSide.castShadow = true;
            byscha.add(bSide);
        }
        // Front facade with wide open workshop doorway
        for (const fx of [-2.2, 2.2]) {
            const fWall = new THREE.Mesh(new THREE.BoxGeometry(1.8, 3.0, 0.18), byschaWallMat);
            fWall.position.set(fx, 1.6, 2.1);
            fWall.castShadow = true;
            byscha.add(fWall);
        }
        const bRoof = new THREE.Mesh(new THREE.BoxGeometry(6.9, 0.20, 4.9), darkSteelMat);
        bRoof.position.set(0, 3.2, 0);
        bRoof.rotation.x = 0.08;
        bRoof.castShadow = true;
        byscha.add(bRoof);

        // Glowing overhead workshop lamp inside byscha
        const workLamp = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.10, 0.22), warmLampMat);
        workLamp.position.set(0, 2.95, -0.4);
        byscha.add(workLamp);

        // Heavy Weapon Upgrade Workbench + tool pegboard + red rolling tool chest + welding tanks
        const benchTop = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.12, 0.95), woodMat);
        benchTop.position.set(-0.6, 1.05, -1.45);
        byscha.add(benchTop);
        for (const lx of [-1.85, 0.65]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.95, 0.85), darkSteelMat);
            leg.position.set(lx, 0.55, -1.45);
            byscha.add(leg);
        }
        const pegboard = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.05, 0.08), rustMetalMat);
        pegboard.position.set(-0.6, 1.95, -1.96);
        byscha.add(pegboard);
        const toolChest = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.25, 0.72), toolRedMat);
        toolChest.position.set(1.85, 0.82, -1.55);
        byscha.add(toolChest);
        // Twin welding gas cylinders (blue oxygen + dark-red acetylene)
        const gas1 = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 1.55, 8), craneBlueMat);
        gas1.position.set(-2.55, 0.95, -1.5);
        byscha.add(gas1);
        const gas2 = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 1.40, 8), magnetRedMat);
        gas2.position.set(-2.15, 0.88, -1.55);
        byscha.add(gas2);

        group.add(byscha);

        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(5.4, 15, 5.4), offset: new THREE.Vector3(craneX, 0, 0) },
            { type: ColliderType.BOX, size: new THREE.Vector3(11.0, 5.5, 9.5), offset: new THREE.Vector3(scrapCenter.x, 0, 0) },
            { type: ColliderType.BOX, size: new THREE.Vector3(6.6, 3.4, 4.6), offset: new THREE.Vector3(craneX, 0, 7.2) }
        ];
        return group;
    },

    /**
     * SECTOR 0 POI — Train Station Corrugated Workshop Shed ("Sinusplåtskjul / Arbetsbod")
     * Open front long side (+Z) with glowing ceiling fluorescent tubes ("lysrör"),
     * workbench + tool pegboard, cardboard boxes, industrial shelves with crates & liquid canisters,
     * large steel train gears ("kugghjul") & stacked spare steel train rails ("räls på hög").
     */
    createTrainWorkshop: () => {
        const group = new THREE.Group();

        const sheetMat = new THREE.MeshStandardMaterial({ color: 0x76808a, roughness: 0.52, metalness: 0.65, userData: { isSharedAsset: true } });
        const darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x262a30, roughness: 0.55, metalness: 0.72, userData: { isSharedAsset: true } });
        const concreteMat = MATERIALS.concrete || new THREE.MeshStandardMaterial({ color: 0x686c72, roughness: 0.92, userData: { isSharedAsset: true } });
        const woodMat = MATERIALS.wood || new THREE.MeshStandardMaterial({ color: 0x7a5636, roughness: 0.88, userData: { isSharedAsset: true } });
        const cardboardMat = new THREE.MeshStandardMaterial({ color: 0xa47d4e, roughness: 0.94, userData: { isSharedAsset: true } });
        const fluorMat = new THREE.MeshBasicMaterial({ color: 0xe6fbff, userData: { isSharedAsset: true } });
        const jugRedMat = new THREE.MeshStandardMaterial({ color: 0xc22828, roughness: 0.45, userData: { isSharedAsset: true } });
        const jugBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d68b8, roughness: 0.45, userData: { isSharedAsset: true } });
        const jugYellowMat = new THREE.MeshStandardMaterial({ color: 0xd4a422, roughness: 0.45, userData: { isSharedAsset: true } });

        // 1. Concrete workshop slab (9.4m wide x 5.2m deep)
        const slab = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.24, 5.2), concreteMat);
        slab.position.y = 0.12;
        slab.receiveShadow = true;
        group.add(slab);

        // 2. Corrugated sheet metal walls (back -Z, left -X, right +X; FRONT LONG SIDE +Z WIDE OPEN!)
        const sheetParts: THREE.BufferGeometry[] = [];
        const backWall = new THREE.BoxGeometry(9.2, 3.2, 0.14);
        backWall.translate(0, 1.84, -2.45);
        sheetParts.push(backWall);
        // Vertical sinusoidal ribs along back wall
        for (let rx = -4.4; rx <= 4.4; rx += 0.36) {
            const rib = new THREE.BoxGeometry(0.10, 3.2, 0.20);
            rib.translate(rx, 1.84, -2.45);
            sheetParts.push(rib);
        }
        for (const sx of [-4.55, 4.55]) {
            const sideWall = new THREE.BoxGeometry(0.14, 3.2, 5.0);
            sideWall.translate(sx, 1.84, 0);
            sheetParts.push(sideWall);
            for (let rz = -2.2; rz <= 2.2; rz += 0.38) {
                const sRib = new THREE.BoxGeometry(0.20, 3.2, 0.10);
                sRib.translate(sx, 1.84, rz);
                sheetParts.push(sRib);
            }
        }
        // Sloped corrugated roof with overhang
        const roof = new THREE.BoxGeometry(9.8, 0.16, 5.8);
        roof.rotateX(0.08);
        roof.translate(0, 3.55, 0.1);
        sheetParts.push(roof);

        const shedShell = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(sheetParts), sheetMat);
        shedShell.castShadow = true;
        shedShell.receiveShadow = true;
        group.add(shedShell);

        // Front steel corner support posts
        for (const px of [-4.5, 4.5]) {
            const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 3.35, 0.16), darkSteelMat);
            post.position.set(px, 1.85, 2.42);
            post.castShadow = true;
            group.add(post);
        }

        // 3. Overhead glowing fluorescent tube lights ("lysrör i taket")
        for (const lx of [-2.2, 2.2]) {
            const housing = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.10, 0.28), darkSteelMat);
            housing.position.set(lx, 3.34, 0.2);
            group.add(housing);
            const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.95, 8), fluorMat);
            tube.rotation.z = Math.PI / 2;
            tube.position.set(lx, 3.26, 0.2);
            group.add(tube);
        }

        // 4. Heavy Workbench + Hanging Tool Pegboard (center-left back wall)
        const benchTop = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 1.05), woodMat);
        benchTop.position.set(-1.3, 1.12, -1.75);
        benchTop.castShadow = true;
        group.add(benchTop);
        for (const bx of [-2.85, 0.25]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.90, 0.95), darkSteelMat);
            leg.position.set(bx, 0.65, -1.75);
            group.add(leg);
        }
        // Tool pegboard + mounted wrenches/hammers
        const pegboard = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.15, 0.08), darkSteelMat);
        pegboard.position.set(-1.3, 2.05, -2.32);
        group.add(pegboard);
        for (let t = 0; t < 7; t++) {
            const tool = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.42 + (t % 2) * 0.16, 0.06), sheetMat);
            tool.position.set(-2.5 + t * 0.40, 2.05, -2.24);
            group.add(tool);
        }

        // 5. Industrial Shelving Rack with Crates & Colored Liquid Canisters ("hyllor med lådor och vätska")
        const shelfX = 2.6;
        for (const sx of [shelfX - 1.35, shelfX + 1.35]) {
            for (const sz of [-2.15, -1.35]) {
                const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.4, 0.08), darkSteelMat);
                post.position.set(sx, 1.44, sz);
                group.add(post);
            }
        }
        for (let sy = 0.72; sy <= 2.22; sy += 0.75) {
            const plank = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.06, 0.88), woodMat);
            plank.position.set(shelfX, sy, -1.75);
            group.add(plank);
        }
        // Liquid canisters / oil jugs on middle & top shelves
        const jugSpecs: Array<[number, number, number, THREE.Material]> = [
            [1.65, 1.02, -1.75, jugRedMat],
            [2.05, 1.02, -1.70, jugBlueMat],
            [2.45, 1.02, -1.80, jugYellowMat],
            [3.25, 1.76, -1.72, jugBlueMat],
            [3.60, 1.76, -1.78, jugRedMat]
        ];
        for (const [jx, jy, jz, jMat] of jugSpecs) {
            const jug = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.44, 0.22), jMat);
            jug.position.set(jx, jy, jz);
            group.add(jug);
        }
        // Cardboard boxes ("wellpappkartonger") stacked on shelves & left floor corner
        const boxSpecs: Array<[number, number, number, number, number, number, number]> = [
            [2.0, 1.75, -1.75, 0.72, 0.48, 0.62, 0.05],
            [3.1, 1.00, -1.75, 0.68, 0.46, 0.58, -0.08],
            [-3.75, 0.56, -1.65, 0.78, 0.64, 0.72, 0.12],
            [-3.70, 1.16, -1.62, 0.62, 0.52, 0.58, -0.22],
            [-3.65, 0.52, -0.75, 0.68, 0.56, 0.64, 0.30]
        ];
        for (const [cx, cy, cz, w, h, d, ry] of boxSpecs) {
            const cBox = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), cardboardMat);
            cBox.position.set(cx, cy, cz);
            cBox.rotation.y = ry;
            cBox.castShadow = true;
            group.add(cBox);
        }

        // 6. Spare Train Parts: Large Steel Gears ("kugghjul") & Stacked Spare Steel Rails ("räls på hög")
        for (let g = 0; g < 2; g++) {
            const gear = new THREE.Group();
            const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.52 - g * 0.12, 0.52 - g * 0.12, 0.12, 14), darkSteelMat);
            rim.rotation.x = Math.PI / 2;
            gear.add(rim);
            for (let tooth = 0; tooth < 10; tooth++) {
                const a = (tooth / 10) * Math.PI * 2;
                const tMesh = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 0.12), darkSteelMat);
                tMesh.position.set(Math.cos(a) * (0.54 - g * 0.12), Math.sin(a) * (0.54 - g * 0.12), 0);
                tMesh.rotation.z = a;
                gear.add(tMesh);
            }
            gear.position.set(g === 0 ? 0.65 : 1.05, g === 0 ? 0.74 : 0.62, -2.02 + g * 0.16);
            gear.rotation.x = -0.18;
            gear.rotation.y = g * 0.25;
            group.add(gear);
        }

        // Stacked pile of spare steel train rails ("räls på hög") right beside the east side (+X)
        const railGeo = new THREE.BoxGeometry(0.14, 0.18, 4.4);
        const railOffsets: Array<[number, number]> = [
            [5.35, 0.12], [5.58, 0.12], [5.81, 0.12], [6.04, 0.12],
            [5.46, 0.30], [5.69, 0.30], [5.92, 0.30],
            [5.60, 0.48], [5.82, 0.48]
        ];
        for (const [rx, ry] of railOffsets) {
            const rail = new THREE.Mesh(railGeo, darkSteelMat);
            rail.position.set(rx, ry, 0.1);
            rail.castShadow = true;
            group.add(rail);
        }

        group.userData.colliders = [
            { type: ColliderType.BOX, size: new THREE.Vector3(9.4, 3.6, 5.2) }
        ];
        return group;
    }
};
