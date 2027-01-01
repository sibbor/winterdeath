import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MATERIALS } from '../../../utils/assets';
import { patchWinterSnowMaterial } from '../../../utils/assets/materials_snow';
import { MaterialType } from '../../../content/environment';
import { VehicleID } from '../../../entities/vehicles/VehicleTypes';

/**
 * VehicleGenerator
 * Dedicated generator for all driveable and static vehicles.
 * Optimized for Zero-GC, shared geometries, and fake emissive lighting.
 */

const S = 1.5;

// --- PERFORMANCE SCRATCHPADS ---
const _v1 = new THREE.Vector3();
const _m1 = new THREE.Matrix4();

// --- SHARED GEOMETRIES ---
const SHARED_GEOMETRIES = {
    box: new THREE.BoxGeometry(1, 1, 1),
    tire16: new THREE.CylinderGeometry(1, 1, 1, 16),
    tire12: new THREE.CylinderGeometry(1, 1, 1, 12),
    sphere: new THREE.SphereGeometry(1, 8, 8),
};
for (const geo of Object.values(SHARED_GEOMETRIES)) {
    geo.userData.isSharedAsset = true;
}

let cachedBoatGeo: THREE.BufferGeometry | null = null;
let cachedBoatMat: THREE.MeshStandardMaterial | null = null;
const vehicleBodyCache: Record<number, THREE.MeshStandardMaterial> = {};

// --- PROCEDURAL VEHICLE TEXTURE & BUMP MAP CACHE (Zero-GC, created once) ---
let _roadTireMat: THREE.MeshStandardMaterial | null = null;
let _offroadTireMat: THREE.MeshStandardMaterial | null = null;
let _offroadMetalBumpTex: THREE.CanvasTexture | null = null;
let _alloyRimMat: THREE.MeshStandardMaterial | null = null;
let _tractorRimMat: THREE.MeshStandardMaterial | null = null;
let _policeSideMat: THREE.MeshStandardMaterial | null = null;
let _policeHoodMat: THREE.MeshStandardMaterial | null = null;
let _ambulanceSideMatL: THREE.MeshStandardMaterial | null = null;
let _ambulanceSideMatR: THREE.MeshStandardMaterial | null = null;
let _ambulanceHoodMat: THREE.MeshStandardMaterial | null = null;
const _plateMatCache: Record<string, THREE.MeshStandardMaterial> = {};

function getOffroadMetalBumpTex(): THREE.CanvasTexture | null {
    if (_offroadMetalBumpTex) return _offroadMetalBumpTex;
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);
    // Subtle industrial panel seams, rivets & weathered mud/paint grain
    for (let i = 0; i < 1600; i++) {
        const x = (i * 73) % 256;
        const y = (i * 137) % 256;
        const v = 105 + ((i * 29) % 48);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(x, y, 2 + (i % 3), 2 + ((i >> 1) % 3));
    }
    ctx.strokeStyle = '#505050';
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, 240, 240);
    ctx.beginPath();
    ctx.moveTo(8, 128); ctx.lineTo(248, 128);
    ctx.stroke();
    // Rivet dots
    ctx.fillStyle = '#c8c8c8';
    for (let rx = 20; rx <= 236; rx += 24) {
        ctx.beginPath(); ctx.arc(rx, 18, 2.5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(rx, 120, 2.5, 0, Math.PI * 2); ctx.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    tex.userData.isSharedAsset = true;
    _offroadMetalBumpTex = tex;
    return tex;
}

function getTireMaterial(offroad: boolean = false): THREE.MeshStandardMaterial {
    if (offroad && _offroadTireMat) return _offroadTireMat;
    if (!offroad && _roadTireMat) return _roadTireMat;
    if (typeof document === 'undefined') return MATERIALS.vehicleTire as THREE.MeshStandardMaterial;

    const c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    const ctx = c.getContext('2d')!;
    const b = document.createElement('canvas');
    b.width = 256; b.height = 128;
    const bctx = b.getContext('2d')!;

    ctx.fillStyle = '#090a0c';
    ctx.fillRect(0, 0, 256, 128);
    bctx.fillStyle = '#252525';
    bctx.fillRect(0, 0, 256, 128);

    if (offroad) {
        // Deep agricultural / off-road chevron V-lugs for Tractor & Timber Truck!
        ctx.fillStyle = '#15171b';
        bctx.fillStyle = '#f0f0f0';
        for (let x = -32; x < 288; x += 26) {
            ctx.beginPath();
            ctx.moveTo(x, 6); ctx.lineTo(x + 14, 6); ctx.lineTo(x + 28, 62); ctx.lineTo(x + 14, 62);
            ctx.closePath(); ctx.fill();
            ctx.beginPath();
            ctx.moveTo(x + 13, 122); ctx.lineTo(x + 27, 122); ctx.lineTo(x + 41, 66); ctx.lineTo(x + 27, 66);
            ctx.closePath(); ctx.fill();

            bctx.beginPath();
            bctx.moveTo(x, 6); bctx.lineTo(x + 14, 6); bctx.lineTo(x + 28, 62); bctx.lineTo(x + 14, 62);
            bctx.closePath(); bctx.fill();
            bctx.beginPath();
            bctx.moveTo(x + 13, 122); bctx.lineTo(x + 27, 122); bctx.lineTo(x + 41, 66); bctx.lineTo(x + 27, 66);
            bctx.closePath(); bctx.fill();
        }
    } else {
        // Road winter tire circumferential channels + snow sipes
        ctx.fillStyle = '#131518';
        bctx.fillStyle = '#c0c0c0';
        for (const ry of [12, 42, 72, 102]) {
            ctx.fillRect(0, ry, 256, 18);
            bctx.fillRect(0, ry, 256, 18);
        }
        ctx.fillStyle = '#050607';
        bctx.fillStyle = '#181818';
        for (let x = 0; x < 256; x += 16) {
            ctx.fillRect(x, 0, 3, 128);
            bctx.fillRect(x, 0, 3, 128);
        }
    }

    const colTex = new THREE.CanvasTexture(c);
    colTex.colorSpace = THREE.SRGBColorSpace;
    colTex.wrapS = THREE.RepeatWrapping; colTex.wrapT = THREE.RepeatWrapping;
    colTex.repeat.set(offroad ? 2 : 3, 1);
    colTex.userData.isSharedAsset = true;

    const bumpTex = new THREE.CanvasTexture(b);
    bumpTex.wrapS = THREE.RepeatWrapping; bumpTex.wrapT = THREE.RepeatWrapping;
    bumpTex.repeat.set(offroad ? 2 : 3, 1);
    bumpTex.userData.isSharedAsset = true;

    const mat = new THREE.MeshStandardMaterial({
        map: colTex,
        bumpMap: bumpTex,
        bumpScale: offroad ? 0.14 : 0.045,
        roughness: 0.92,
        metalness: 0.02
    });
    mat.userData.isSharedAsset = true;
    if (offroad) _offroadTireMat = mat;
    else _roadTireMat = mat;
    return mat;
}

function getRimMaterial(tractorYellow: boolean = false): THREE.MeshStandardMaterial {
    if (tractorYellow) {
        if (!_tractorRimMat) {
            _tractorRimMat = new THREE.MeshStandardMaterial({ color: 0xd9a726, roughness: 0.52, metalness: 0.35 });
            _tractorRimMat.userData.isSharedAsset = true;
        }
        return _tractorRimMat;
    }
    if (!_alloyRimMat) {
        _alloyRimMat = new THREE.MeshStandardMaterial({ color: 0xbec5ce, roughness: 0.32, metalness: 0.78 });
        _alloyRimMat.userData.isSharedAsset = true;
    }
    return _alloyRimMat;
}

function getSwedishPlateMaterial(reg: string): THREE.MeshStandardMaterial {
    if (_plateMatCache[reg]) return _plateMatCache[reg];
    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f4f6f8';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = '#18181b';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 60);
    // Blue Swedish EU band on left
    ctx.fillStyle = '#003399';
    ctx.fillRect(4, 4, 34, 56);
    ctx.fillStyle = '#ffcc00';
    ctx.beginPath(); ctx.arc(21, 20, 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('S', 21, 52);
    // Registration letters
    ctx.fillStyle = '#111111';
    ctx.font = '900 38px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(reg, 146, 35);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.isSharedAsset = true;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45, metalness: 0.1 });
    mat.userData.isSharedAsset = true;
    _plateMatCache[reg] = mat;
    return mat;
}

/**
 * Extrudes a 2D side-profile polygon [(z, y), ...] along the X axis (centered at x = 0),
 * with subtle bevels for crisp automotive body highlights!
 * Local +Z = vehicle forward, +Y = up.
 */
function createSculptedProfileGeo(pts: Array<[number, number]>, width: number, bevel = 0.04 * S): THREE.BufferGeometry {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) {
        shape.lineTo(pts[i][0], pts[i][1]);
    }
    shape.closePath();

    const innerW = Math.max(0.1, width - bevel * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: innerW,
        bevelEnabled: bevel > 0,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 1,
        curveSegments: 1
    });
    // Map ExtrudeGeometry (shapeX=z, shapeY=y, extrudeZ=x) -> vehicle space (+Z forward, +Y up, centered X)
    geo.translate(0, 0, -innerW * 0.5);
    geo.rotateY(-Math.PI / 2);
    geo.computeVertexNormals();
    return geo;
}

/**
 * Places a flush angled glass pane spanning between two (z, y) endpoints along the vehicle centerline.
 */
function addSlopedWindow(
    chassis: THREE.Group,
    width: number,
    zBottom: number, yBottom: number,
    zTop: number, yTop: number,
    outwardNormalSign: 1 | -1
) {
    const dz = zTop - zBottom;
    const dy = yTop - yBottom;
    const len = Math.hypot(dz, dy);
    const midZ = (zBottom + zTop) * 0.5;
    const midY = (yBottom + yTop) * 0.5;
    const angleX = Math.atan2(dz, dy); // tilt from vertical

    const pane = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleWindow);
    pane.scale.set(width, len, 0.045 * S);
    // Offset outward past the 0.04*S profile bevel along the true surface normal so glass sits crisp & visible
    const offset = 0.055 * S;
    const ny = (Math.abs(dz) / len) * offset;
    const nz = (dy / len) * outwardNormalSign * offset;
    pane.position.set(0, midY + ny, midZ + nz);
    pane.rotation.x = angleX;
    chassis.add(pane);
    return pane;
}

/**
 * Builds a flat 2D polygon geometry with normalized [0..1] UVs for flush slanted side decals & windows
 * (follows A-pillar / C-pillar slopes cleanly with zero rectangular overhang!).
 */
function createSlantedSideGeo(pts: Array<[number, number]>, uMin: number, uMax: number, vMin: number, vMax: number): THREE.ShapeGeometry {
    const sh = new THREE.Shape();
    sh.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) sh.lineTo(pts[i][0], pts[i][1]);
    sh.closePath();
    const g = new THREE.ShapeGeometry(sh);
    const pos = g.attributes.position;
    const uv = g.attributes.uv;
    const du = Math.max(1e-5, uMax - uMin);
    const dv = Math.max(1e-5, vMax - vMin);
    for (let i = 0; i < pos.count; i++) {
        uv.setXY(i, (pos.getX(i) - uMin) / du, (pos.getY(i) - vMin) / dv);
    }
    uv.needsUpdate = true;
    return g;
}

function getSwedishPoliceSideMat(): THREE.MeshStandardMaterial {
    if (_policeSideMat) return _policeSideMat;
    const c = document.createElement('canvas');
    c.width = 512; c.height = 128;
    const ctx = c.getContext('2d')!;
    // Authentic Volvo V90CC Swedish Police livery (ref #2): white body, bold blue & neon-yellow lower blocks, crest + POLIS
    ctx.fillStyle = '#f4f6f8';
    ctx.fillRect(0, 0, 512, 128);
    // Large alternating navy-blue & fluorescent-yellow blocks along lower doors
    const blocks: Array<[number, number, string]> = [
        [0, 96, '#003d8f'], [96, 108, '#d7eb1c'], [204, 114, '#003d8f'], [318, 102, '#d7eb1c'], [420, 92, '#003d8f']
    ];
    for (const [bx, bw, col] of blocks) {
        ctx.fillStyle = col;
        ctx.fillRect(bx, 74, bw, 46);
    }
    // Neon-yellow beltline accent on front & rear fender shoulder
    ctx.fillStyle = '#d7eb1c';
    ctx.fillRect(0, 54, 72, 20);
    ctx.fillRect(422, 54, 90, 20);
    // Swedish Police crest emblem (blue shield + gold crown)
    ctx.fillStyle = '#003875';
    ctx.beginPath(); ctx.arc(138, 42, 22, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(126, 33, 24, 16);
    // Bold blue POLIS lettering
    ctx.fillStyle = '#003d8f';
    ctx.font = '900 48px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('POLIS', 176, 44);
    // Small call sign 52-9110
    ctx.fillStyle = '#003d8f';
    ctx.font = 'bold 18px monospace';
    ctx.fillText('52-9110', 362, 46);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.isSharedAsset = true;
    _policeSideMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.32, metalness: 0.16 });
    _policeSideMat.userData.isSharedAsset = true;
    return _policeSideMat;
}

function getSwedishPoliceHoodMat(): THREE.MeshStandardMaterial {
    if (_policeHoodMat) return _policeHoodMat;
    const c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#f4f6f8';
    ctx.fillRect(0, 0, 256, 128);
    ctx.fillStyle = '#003d8f';
    ctx.fillRect(0, 0, 28, 128);
    ctx.fillRect(228, 0, 28, 128);
    ctx.fillStyle = '#d7eb1c';
    ctx.fillRect(28, 0, 12, 128);
    ctx.fillRect(216, 0, 12, 128);
    ctx.fillStyle = '#003d8f';
    ctx.font = '900 50px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('POLIS', 128, 66);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.isSharedAsset = true;
    _policeHoodMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.32, metalness: 0.16 });
    _policeHoodMat.userData.isSharedAsset = true;
    return _policeHoodMat;
}

function getSwedishAmbulanceSideMat(driverSide: boolean = false): THREE.MeshStandardMaterial {
    if (!driverSide && _ambulanceSideMatL) return _ambulanceSideMatL;
    if (driverSide && _ambulanceSideMatR) return _ambulanceSideMatR;
    const c = document.createElement('canvas');
    c.width = 512; c.height = 256;
    const ctx = c.getContext('2d')!;
    // Authentic VGR Swedish Sprinter Ambulance (ref #1): bright yellow, red-orange stripes, green/yellow Battenburg, blue Star of Life + AMBULANS
    ctx.fillStyle = '#ece41e';
    ctx.fillRect(0, 0, 512, 256);
    // Upper red roof-line stripe
    ctx.fillStyle = '#e63222';
    ctx.fillRect(0, 8, 512, 12);
    // Blue Star of Life (6-bar asterisk) + bold blue AMBULANS on REAR panel
    // Note: on -X (passenger side, rotY = -PI/2) u=0 is rear (-Z), while on +X (driver side, rotY = +PI/2) u=1 is rear (-Z)!
    const cx = driverSide ? 402 : 110;
    const cy = 72;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = '#0066cc';
    for (let a = 0; a < 3; a++) {
        ctx.save();
        ctx.rotate((a * Math.PI) / 3);
        ctx.fillRect(-7, -28, 14, 56);
        ctx.restore();
    }
    ctx.restore();
    ctx.fillStyle = '#0066cc';
    ctx.font = '900 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('AMBULANS', cx, 128);
    // Mid red-orange horizontal stripe
    ctx.fillStyle = '#f03e24';
    ctx.fillRect(0, 142, 512, 18);
    // Green & yellow Battenburg checkerboard
    const cols = ['#00843d', '#ece41e'];
    const cw = 32;
    for (let i = 0; i < 16; i++) {
        ctx.fillStyle = cols[i % 2];
        ctx.fillRect(i * cw, 166, cw, 20);
        ctx.fillStyle = cols[(i + 1) % 2];
        ctx.fillRect(i * cw, 186, cw, 20);
    }
    // Dark charcoal lower band + bottom red-orange reflector bar
    ctx.fillStyle = '#26292e';
    ctx.fillRect(0, 210, 512, 22);
    ctx.fillStyle = '#f03e24';
    ctx.fillRect(88, 234, 320, 16);
    // Call sign 3 51 9330 near FRONT fender (right on passenger side, left on driver side)
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 18px monospace';
    if (driverSide) {
        ctx.textAlign = 'left';
        ctx.fillText('3 51 9330', 24, 157);
    } else {
        ctx.textAlign = 'right';
        ctx.fillText('3 51 9330', 488, 157);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.isSharedAsset = true;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, metalness: 0.12 });
    mat.userData.isSharedAsset = true;
    if (driverSide) _ambulanceSideMatR = mat;
    else _ambulanceSideMatL = mat;
    return mat;
}

function getSwedishAmbulanceHoodMat(): THREE.MeshStandardMaterial {
    if (_ambulanceHoodMat) return _ambulanceHoodMat;
    const c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ece41e';
    ctx.fillRect(0, 0, 256, 128);
    // Twin red-orange hood stripes flanking blue Star of Life (ref #1!)
    ctx.fillStyle = '#f03e24';
    ctx.fillRect(28, 12, 34, 92);
    ctx.fillRect(194, 12, 34, 92);
    ctx.save();
    ctx.translate(128, 56);
    ctx.fillStyle = '#0066cc';
    for (let a = 0; a < 3; a++) {
        ctx.save();
        ctx.rotate((a * Math.PI) / 3);
        ctx.fillRect(-6, -24, 12, 48);
        ctx.restore();
    }
    ctx.restore();
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 18px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('3 51 9330', 128, 118);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData.isSharedAsset = true;
    _ambulanceHoodMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, metalness: 0.12 });
    _ambulanceHoodMat.userData.isSharedAsset = true;
    return _ambulanceHoodMat;
}

let _vasttrafikTexCache: {
    frontLed: THREE.CanvasTexture;
    sideLed: THREE.CanvasTexture;
    backLed: THREE.CanvasTexture;
    sideLiveryLeft: THREE.CanvasTexture;
    sideLiveryRight: THREE.CanvasTexture;
    licensePlate: THREE.CanvasTexture;
} | null = null;

function getVasttrafikTextures() {
    if (_vasttrafikTexCache) return _vasttrafikTexCache;
    if (typeof document === 'undefined') return null;

    const makeDotMatrixLed = (text: string, w: number, h: number, fontSize: number) => {
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#0d1014';
        ctx.fillRect(0, 0, w, h);
        // Subtle LED matrix grid dots in background
        ctx.fillStyle = '#181c22';
        for (let y = 4; y < h; y += 6) {
            for (let x = 4; x < w; x += 6) {
                ctx.fillRect(x, y, 2, 2);
            }
        }
        // Glowing amber LED lettering
        ctx.save();
        ctx.shadowColor = '#ff7b00';
        ctx.shadowBlur = 10;
        ctx.fillStyle = '#ffaa28';
        ctx.font = `bold ${fontSize}px "Consolas", "Courier New", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, w / 2, h / 2 + 2);
        ctx.restore();
        // Overlay crisp pixel grid lines so it reads like real amber LED dots
        ctx.fillStyle = 'rgba(10,12,15,0.42)';
        for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 2);
        for (let x = 0; x < w; x += 6) ctx.fillRect(x, 0, 2, h);

        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        return tex;
    };

    const makeSideLivery = (flipX: boolean) => {
        const c = document.createElement('canvas');
        c.width = 1024; c.height = 192;
        const ctx = c.getContext('2d')!;
        ctx.clearRect(0, 0, 1024, 192);
        ctx.save();
        if (flipX) {
            ctx.translate(1024, 0);
            ctx.scale(-1, 1);
        }
        // Iconic Västtrafik slanted light-blue checkerboard/stripe mosaic between front wheel and middle door
        const baseX = 590;
        const skew = -0.18;
        ctx.save();
        ctx.transform(1, 0, skew, 1, 0, 0);
        const colW = 36;
        const rowH = 48;
        for (let col = 0; col < 5; col++) {
            for (let row = 0; row < 4; row++) {
                const isLight = (col + row) % 2 === 0;
                ctx.fillStyle = isLight ? 'rgba(138, 214, 248, 0.62)' : 'rgba(96, 194, 240, 0.32)';
                ctx.fillRect(baseX + col * colW, row * rowH, colW - 2, rowH);
            }
        }
        ctx.restore();

        // Crisp white "västtrafik" logo near rear + fleet number "6956" near front
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.font = 'bold 24px Arial, Helvetica, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('västtrafik', 42, 42);
        ctx.font = 'bold 22px Arial, Helvetica, sans-serif';
        ctx.fillText('6956', 855, 118);

        // Amber side marker lamps along lower skirt
        ctx.fillStyle = '#ff8811';
        for (const mx of [130, 340, 560, 770]) {
            ctx.fillRect(mx, 152, 22, 10);
        }
        ctx.restore();

        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 8;
        return tex;
    };

    // Swedish EU license plate "SBA 685"
    const pCanvas = document.createElement('canvas');
    pCanvas.width = 256; pCanvas.height = 64;
    const pCtx = pCanvas.getContext('2d')!;
    pCtx.fillStyle = '#f4f4f0';
    pCtx.fillRect(0, 0, 256, 64);
    pCtx.strokeStyle = '#1b1d20';
    pCtx.lineWidth = 4;
    pCtx.strokeRect(2, 2, 252, 60);
    pCtx.fillStyle = '#003399';
    pCtx.fillRect(4, 4, 30, 56);
    pCtx.fillStyle = '#ffffff';
    pCtx.font = 'bold 22px Arial, sans-serif';
    pCtx.textAlign = 'center';
    pCtx.textBaseline = 'middle';
    pCtx.fillText('S', 19, 44);
    pCtx.fillStyle = '#111316';
    pCtx.font = '900 40px Arial, Helvetica, sans-serif';
    pCtx.fillText('SBA 685', 146, 35);
    const licensePlate = new THREE.CanvasTexture(pCanvas);
    licensePlate.colorSpace = THREE.SRGBColorSpace;
    licensePlate.anisotropy = 8;

    _vasttrafikTexCache = {
        frontLed: makeDotMatrixLed('Västtrafik', 512, 112, 68),
        sideLed: makeDotMatrixLed('Västtrafik', 256, 64, 36),
        backLed: makeDotMatrixLed('159', 256, 112, 74),
        sideLiveryLeft: makeSideLivery(false),
        sideLiveryRight: makeSideLivery(true),
        licensePlate
    };
    return _vasttrafikTexCache;
}


export const createSignMesh = (text: string, width: number, height: number, textColor: string = '#ffaa00', bgColor: string = '#000000') => {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;

    // [VINTERDÖD MOD] Dynamic aspect ratio to prevent stretching
    const aspect = width / height;
    if (aspect >= 1) {
        canvas.width = 512;
        canvas.height = Math.round(512 / aspect);
    } else {
        canvas.height = 512;
        canvas.width = Math.round(512 * aspect);
    }

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Font size relative to height for consistent padding
    const fontSize = Math.round(canvas.height * 0.75);
    ctx.font = `bold ${fontSize}px Arial`;
    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2);

    const tex = new THREE.CanvasTexture(canvas);
    // Återanvänd basmaterialet för skyltar för att minimera shader-program
    const mat = MATERIALS.vehicleSign.clone();
    mat.map = tex;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat);
    return mesh;
};

export const VehicleGenerator = {

    createBoat: (): THREE.Mesh => {
        if (!cachedBoatMat) {
            cachedBoatMat = new THREE.MeshStandardMaterial({
                color: 0xffffff,
                vertexColors: true,
                roughness: 0.84,
                metalness: 0.04,
                flatShading: true,
                side: THREE.DoubleSide
            });
            cachedBoatMat.userData.isSharedAsset = true;
        }

        if (!cachedBoatGeo) {
            const parts: THREE.BufferGeometry[] = [];
            const tmpColor = new THREE.Color();
            const quatScratch = new THREE.Quaternion();
            const eulerScratch = new THREE.Euler();
            const scaleScratch = new THREE.Vector3(1, 1, 1);

            const colorGeo = (geo: THREE.BufferGeometry, hex: number) => {
                const g = geo.index ? geo.toNonIndexed() : geo;
                if (g.attributes.uv) g.deleteAttribute('uv');
                const count = g.attributes.position.count;
                const colors = new Float32Array(count * 3);
                tmpColor.setHex(hex);
                for (let i = 0; i < count; i++) {
                    colors[i * 3] = tmpColor.r;
                    colors[i * 3 + 1] = tmpColor.g;
                    colors[i * 3 + 2] = tmpColor.b;
                }
                g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
                if (!g.attributes.normal) g.computeVertexNormals();
                return g;
            };

            const addBox = (
                w: number, h: number, d: number,
                tx: number, ty: number, tz: number,
                hex: number,
                rx = 0, ry = 0, rz = 0
            ) => {
                const raw = new THREE.BoxGeometry(w * S, h * S, d * S);
                eulerScratch.set(rx, ry, rz);
                quatScratch.setFromEuler(eulerScratch);
                _m1.compose(_v1.set(tx * S, ty * S, tz * S), quatScratch, scaleScratch);
                raw.applyMatrix4(_m1);
                parts.push(colorGeo(raw, hex));
                raw.dispose();
            };

            const addCyl = (
                rTop: number, rBot: number, len: number,
                tx: number, ty: number, tz: number,
                hex: number,
                rx = 0, ry = 0, rz = 0
            ) => {
                const raw = new THREE.CylinderGeometry(rTop * S, rBot * S, len * S, 6);
                eulerScratch.set(rx, ry, rz);
                quatScratch.setFromEuler(eulerScratch);
                _m1.compose(_v1.set(tx * S, ty * S, tz * S), quatScratch, scaleScratch);
                raw.applyMatrix4(_m1);
                parts.push(colorGeo(raw, hex));
                raw.dispose();
            };

            // --- PARAMETRIC NORDIC WOODEN ROWBOAT (TRÄEKA) HULL ---
            // Warm weathered pine/oak palette (reads clearly even under night flashlight!)
            const COL_HULL_OUTER = 0x7c4e2d;  // Warm weathered tarred pine hull
            const COL_HULL_LOWER = 0x613b20;  // Darker wet lower strakes
            const COL_GUNWALE    = 0x4b2c17;  // Dark oak gunwale & keel trim
            const COL_BENCH      = 0x9b6b3f;  // Sun-bleached pine seats (tofter)
            const COL_FLOOR      = 0x875c36;  // Duckboards (durkplankor)
            const COL_OAR        = 0xb48453;  // Light ash wooden oars
            const COL_IRON       = 0x2c3036;  // Forged iron oarlocks (årtullar)

            // 9 smooth cross-sections from flat transom stern (z = -2.8) to pointed upturned bow (z = +3.1)
            interface HullSection { z: number; botW: number; chineW: number; topW: number; keelY: number; chineY: number; topY: number; }
            const sections: HullSection[] = [
                { z: -2.80, botW: 0.48, chineW: 0.66, topW: 0.78, keelY: -0.02, chineY: 0.14, topY: 0.70 }, // Stern transom
                { z: -2.10, botW: 0.58, chineW: 0.82, topW: 0.98, keelY: -0.10, chineY: 0.08, topY: 0.66 },
                { z: -1.10, botW: 0.68, chineW: 0.96, topW: 1.12, keelY: -0.15, chineY: 0.04, topY: 0.63 },
                { z:  0.00, botW: 0.70, chineW: 0.98, topW: 1.15, keelY: -0.16, chineY: 0.04, topY: 0.62 }, // Midship widest
                { z:  1.00, botW: 0.60, chineW: 0.86, topW: 1.04, keelY: -0.13, chineY: 0.07, topY: 0.66 },
                { z:  1.85, botW: 0.42, chineW: 0.64, topW: 0.82, keelY: -0.06, chineY: 0.14, topY: 0.73 },
                { z:  2.55, botW: 0.20, chineW: 0.34, topW: 0.48, keelY:  0.06, chineY: 0.25, topY: 0.82 },
                { z:  3.10, botW: 0.03, chineW: 0.04, topW: 0.05, keelY:  0.22, chineY: 0.42, topY: 0.94 }, // Sharp upturned bow stem
            ];

            // Helper to emit a watertight quad (2 triangles) with vertex color
            const hullPos: number[] = [];
            const hullCol: number[] = [];
            const pushTri = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, hex: number) => {
                hullPos.push(ax * S, ay * S, az * S, bx * S, by * S, bz * S, cx * S, cy * S, cz * S);
                tmpColor.setHex(hex);
                hullCol.push(tmpColor.r, tmpColor.g, tmpColor.b, tmpColor.r, tmpColor.g, tmpColor.b, tmpColor.r, tmpColor.g, tmpColor.b);
            };
            const pushQuad = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, hex: number) => {
                pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, hex);
                pushTri(ax, ay, az, cx, cy, cz, dx, dy, dz, hex);
            };

            for (let i = 0; i < sections.length - 1; i++) {
                const a = sections[i];
                const b = sections[i + 1];
                // Bottom floor panels (keel -> chine, both sides)
                pushQuad(0, a.keelY, a.z,  a.chineW, a.chineY, a.z,  b.chineW, b.chineY, b.z,  0, b.keelY, b.z, COL_HULL_LOWER);
                pushQuad(0, a.keelY, a.z,  0, b.keelY, b.z,  -b.chineW, b.chineY, b.z,  -a.chineW, a.chineY, a.z, COL_HULL_LOWER);

                // Side clinker planks (chine -> mid-side -> gunwale, both sides)
                const aMidW = (a.chineW + a.topW) * 0.52;
                const bMidW = (b.chineW + b.topW) * 0.52;
                const aMidY = (a.chineY + a.topY) * 0.5;
                const bMidY = (b.chineY + b.topY) * 0.5;

                // Lower strake
                pushQuad(a.chineW, a.chineY, a.z,  aMidW, aMidY, a.z,  bMidW, bMidY, b.z,  b.chineW, b.chineY, b.z, COL_HULL_LOWER);
                pushQuad(-a.chineW, a.chineY, a.z,  -b.chineW, b.chineY, b.z,  -bMidW, bMidY, b.z,  -aMidW, aMidY, a.z, COL_HULL_LOWER);
                // Upper strake
                pushQuad(aMidW, aMidY, a.z,  a.topW, a.topY, a.z,  b.topW, b.topY, b.z,  bMidW, bMidY, b.z, COL_HULL_OUTER);
                pushQuad(-aMidW, aMidY, a.z,  -bMidW, bMidY, b.z,  -b.topW, b.topY, b.z,  -a.topW, a.topY, a.z, COL_HULL_OUTER);

                // Thick gunwale rim (reling) along top edge so top-down silhouette looks crisp & sturdy
                const rimIn = 0.11;
                pushQuad(a.topW, a.topY, a.z,  a.topW - rimIn, a.topY, a.z,  b.topW - rimIn, b.topY, b.z,  b.topW, b.topY, b.z, COL_GUNWALE);
                pushQuad(-a.topW, a.topY, a.z,  -b.topW, b.topY, b.z,  -b.topW + rimIn, b.topY, b.z,  -a.topW + rimIn, a.topY, a.z, COL_GUNWALE);
            }

            // Solid flat stern transom (akterspegel) closing section[0] cleanly
            const s0 = sections[0];
            pushQuad(-s0.chineW, s0.chineY, s0.z,  s0.chineW, s0.chineY, s0.z,  s0.topW, s0.topY, s0.z,  -s0.topW, s0.topY, s0.z, COL_HULL_OUTER);
            pushTri(0, s0.keelY, s0.z,  s0.chineW, s0.chineY, s0.z,  -s0.chineW, s0.chineY, s0.z, COL_HULL_LOWER);

            const hullGeo = new THREE.BufferGeometry();
            hullGeo.setAttribute('position', new THREE.Float32BufferAttribute(hullPos, 3));
            hullGeo.setAttribute('color', new THREE.Float32BufferAttribute(hullCol, 3));
            hullGeo.computeVertexNormals();
            parts.push(hullGeo);

            // Vertical bow stem post (no protruding keel beam underneath the curved hull)
            addBox(0.12, 0.85, 0.16, 0, 0.56, 3.08, COL_GUNWALE, 0.24, 0, 0);

            // Interior duckboard floor planks (durkplankor)
            for (let p = -2; p <= 2; p++) {
                const len = Math.abs(p) === 2 ? 3.2 : (Math.abs(p) === 1 ? 4.0 : 4.4);
                addBox(0.18, 0.05, len, p * 0.22, 0.07, -0.15, COL_FLOOR);
            }

            // Interior wooden ribs (spant) across floor for authentic craft detail
            for (const rz of [-1.8, -0.9, 0.0, 0.9, 1.7]) {
                const ribW = rz > 1.4 ? 1.15 : (rz < -1.5 ? 1.35 : 1.72);
                addBox(ribW, 0.06, 0.08, 0, 0.05, rz, COL_GUNWALE);
            }

            // Three wooden thwarts / benches (aktertoft, mittoft, förtoft)
            addBox(1.48, 0.08, 0.56, 0, 0.52, -2.42, COL_BENCH); // Stern seat
            addBox(2.04, 0.09, 0.52, 0, 0.48, -0.10, COL_BENCH); // Midship rowing bench
            addBox(1.32, 0.08, 0.54, 0, 0.56,  1.92, COL_BENCH); // Bow triangular-feel fore seat

            // Iron oarlocks (årtullar) on both gunwales
            addBox(0.08, 0.14, 0.10,  1.10, 0.68, 0.25, COL_IRON);
            addBox(0.08, 0.14, 0.10, -1.10, 0.68, 0.25, COL_IRON);

            // Two wooden oars stowed neatly along port & starboard sides
            for (const side of [-1, 1]) {
                // Oar shaft
                addCyl(0.032, 0.038, 3.1, side * 0.82, 0.56, -0.25, COL_OAR, Math.PI * 0.5, side * 0.07, 0);
                // Flat oar blade toward stern
                addBox(0.16, 0.03, 0.72, side * 0.72, 0.56, -1.95, COL_OAR, 0, side * 0.07, 0);
            }

            cachedBoatGeo = BufferGeometryUtils.mergeGeometries(parts, false);
            if (cachedBoatGeo) cachedBoatGeo.userData.isSharedAsset = true;
            for (let i = 0; i < parts.length; i++) parts[i].dispose();
        }

        const boatMesh = new THREE.Mesh(cachedBoatGeo, cachedBoatMat);
        boatMesh.castShadow = true;
        boatMesh.receiveShadow = true;
        return boatMesh;
    },

    createStationWagon: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        // Modern European Estate / Kombi (ref #4: sleek sculpted hood, raked windshield, long roofline, angled tailgate!)
        const mat = VehicleGenerator._getVehicleMaterial(colorOverride ?? 0x4f636e);
        const cW = 1.88 * S; const cD = 4.72 * S;
        const chassisY = 0.66 * S;

        // Sculpted lower body + estate greenhouse silhouette (1 smooth extruded mesh!)
        const bodyGeo = createSculptedProfileGeo([
            [-2.32 * S, 0.34 * S], // Rear lower bumper
            [ 2.34 * S, 0.32 * S], // Front lower bumper
            [ 2.38 * S, 0.72 * S], // Front grille nose
            [ 2.15 * S, 0.96 * S], // Hood leading edge
            [ 1.05 * S, 1.04 * S], // Base of raked windshield
            [ 0.42 * S, 1.54 * S], // Top of windshield / roof front
            [-1.62 * S, 1.52 * S], // Roof rear spoiler lip
            [-2.24 * S, 1.04 * S], // Base of angled rear tailgate glass
            [-2.36 * S, 0.76 * S], // Rear bumper upper
        ], cW);
        const bodyMesh = new THREE.Mesh(bodyGeo, mat);
        bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
        chassis.add(bodyMesh);

        // Dark rocker skirts, front grille, front/rear lower diffusers & rear exhaust
        VehicleGenerator._addPart(chassis, cW * 1.01, 0.12 * S, 4.42 * S, 0, 0.36 * S, 0, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, cW * 0.56, 0.28 * S, 0.08 * S, 0, 0.68 * S, 2.37 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, 0.10 * S, 0.08 * S, 0.30 * S, -0.58 * S, 0.35 * S, -2.35 * S, MATERIALS.steel || MATERIALS.blackMetal);

        // Flush silver roof rails + shark-fin antenna
        const silverMat = getRimMaterial(false);
        VehicleGenerator._addPart(chassis, 0.05 * S, 0.06 * S, 1.92 * S, 0.74 * S, 1.57 * S, -0.58 * S, silverMat);
        VehicleGenerator._addPart(chassis, 0.05 * S, 0.06 * S, 1.92 * S, -0.74 * S, 1.57 * S, -0.58 * S, silverMat);
        VehicleGenerator._addPart(chassis, 0.05 * S, 0.11 * S, 0.22 * S, 0, 1.58 * S, -1.32 * S, MATERIALS.blackMetal);

        // Sculpted side mirrors
        VehicleGenerator._addPart(chassis, 0.22 * S, 0.12 * S, 0.15 * S, cW * 0.5 + 0.10 * S, 1.08 * S, 0.74 * S, mat);
        VehicleGenerator._addPart(chassis, 0.22 * S, 0.12 * S, 0.15 * S, -cW * 0.5 - 0.10 * S, 1.08 * S, 0.74 * S, mat);

        // Raked flush windshield & angled rear tailgate window (100% attached to body!)
        addSlopedWindow(chassis, cW * 0.84, 1.04 * S, 1.05 * S, 0.44 * S, 1.52 * S, 1);
        addSlopedWindow(chassis, cW * 0.82, -2.20 * S, 1.05 * S, -1.64 * S, 1.50 * S, -1);

        // 3-pane side greenhouse windows (flush along both flanks)
        for (const sx of [-1, 1]) {
            const wx = sx * (cW * 0.5 + 0.005 * S);
            VehicleGenerator._addWindow(chassis, 0.03 * S, 0.36 * S, 0.92 * S, wx, 1.26 * S, 0.22 * S);
            VehicleGenerator._addWindow(chassis, 0.03 * S, 0.36 * S, 0.84 * S, wx, 1.26 * S, -0.72 * S);
            VehicleGenerator._addWindow(chassis, 0.03 * S, 0.32 * S, 0.58 * S, wx, 1.25 * S, -1.52 * S);
        }

        // Swedish plates
        const plateMat = getSwedishPlateMaterial('VOL 245');
        VehicleGenerator._addPart(chassis, 0.56 * S, 0.14 * S, 0.03 * S, 0, 0.46 * S, 2.38 * S, plateMat);
        VehicleGenerator._addPart(chassis, 0.56 * S, 0.14 * S, 0.03 * S, 0, 0.76 * S, -2.37 * S, plateMat);

        VehicleGenerator._addTires(root, 4, 0.38 * S, 0.34 * S, 0.95 * S, 1.48 * S, -1.42 * S);
        VehicleGenerator._addLights(chassis, root, cW, 0.52 * S, cD, chassisY);
        VehicleGenerator._addBrakeLights(chassis, root, cW, 0.52 * S, cD, chassisY + 0.08 * S);

        if (addSnow) VehicleGenerator._addSnow(chassis, 1.48 * S, 0.06 * S, 1.9 * S, 0, 1.56 * S, -0.58 * S);

        return VehicleGenerator._finalize(root);
    },

    createSedan: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        // Sleek Modern Fastback Sedan (ref #3: low sporty nose, arched coupe roofline sweeping to short trunk lip!)
        const mat = VehicleGenerator._getVehicleMaterial(colorOverride ?? 0xb81f24);
        const cW = 1.86 * S; const cD = 4.64 * S;
        const chassisY = 0.62 * S;

        const bodyGeo = createSculptedProfileGeo([
            [-2.28 * S, 0.32 * S], // Rear lower bumper
            [ 2.30 * S, 0.30 * S], // Front sporty splitter
            [ 2.34 * S, 0.64 * S], // Low grille nose
            [ 2.02 * S, 0.88 * S], // Sleek hood slope
            [ 0.98 * S, 0.98 * S], // Base of raked windshield
            [ 0.25 * S, 1.46 * S], // Roof peak
            [-0.72 * S, 1.44 * S], // Fastback roof rear
            [-1.78 * S, 1.02 * S], // Trunk deck rear
            [-2.28 * S, 0.94 * S], // Subtle ducktail lip
            [-2.32 * S, 0.68 * S], // Rear bumper
        ], cW);
        const bodyMesh = new THREE.Mesh(bodyGeo, mat);
        bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
        chassis.add(bodyMesh);

        // Sporty dark rocker skirts, mesh grille & twin exhaust tips
        VehicleGenerator._addPart(chassis, cW * 1.01, 0.11 * S, 4.35 * S, 0, 0.34 * S, 0, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, cW * 0.60, 0.26 * S, 0.08 * S, 0, 0.56 * S, 2.33 * S, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, 0.09 * S, 0.08 * S, 0.26 * S, -0.56 * S, 0.34 * S, -2.30 * S, MATERIALS.steel || MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, 0.09 * S, 0.08 * S, 0.26 * S, 0.56 * S, 0.34 * S, -2.30 * S, MATERIALS.steel || MATERIALS.blackMetal);

        // Side mirrors
        VehicleGenerator._addPart(chassis, 0.21 * S, 0.11 * S, 0.14 * S, cW * 0.5 + 0.09 * S, 1.02 * S, 0.72 * S, mat);
        VehicleGenerator._addPart(chassis, 0.21 * S, 0.11 * S, 0.14 * S, -cW * 0.5 - 0.09 * S, 1.02 * S, 0.72 * S, mat);

        // Sleek raked windshield & sweeping fastback rear glass
        addSlopedWindow(chassis, cW * 0.82, 0.96 * S, 0.99 * S, 0.27 * S, 1.44 * S, 1);
        addSlopedWindow(chassis, cW * 0.80, -1.72 * S, 1.03 * S, -0.74 * S, 1.42 * S, -1);

        // Sleek side windows
        for (const sx of [-1, 1]) {
            const wx = sx * (cW * 0.5 + 0.005 * S);
            VehicleGenerator._addWindow(chassis, 0.03 * S, 0.33 * S, 0.86 * S, wx, 1.20 * S, 0.06 * S);
            VehicleGenerator._addWindow(chassis, 0.03 * S, 0.30 * S, 0.82 * S, wx, 1.19 * S, -0.82 * S);
        }

        // Swedish plates
        const plateMat = getSwedishPlateMaterial('SAA 900');
        VehicleGenerator._addPart(chassis, 0.56 * S, 0.14 * S, 0.03 * S, 0, 0.44 * S, 2.34 * S, plateMat);
        VehicleGenerator._addPart(chassis, 0.56 * S, 0.14 * S, 0.03 * S, 0, 0.68 * S, -2.33 * S, plateMat);

        VehicleGenerator._addTires(root, 4, 0.37 * S, 0.33 * S, 0.94 * S, 1.44 * S, -1.38 * S);
        VehicleGenerator._addLights(chassis, root, cW, 0.46 * S, cD, chassisY);
        VehicleGenerator._addBrakeLights(chassis, root, cW, 0.46 * S, cD, chassisY + 0.12 * S);

        if (addSnow) VehicleGenerator._addSnow(chassis, 1.38 * S, 0.06 * S, 1.1 * S, 0, 1.48 * S, -0.22 * S);

        return VehicleGenerator._finalize(root);
    },

    createPoliceCar: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        // Authentic Swedish Police Volvo V90 Cross Country (ref #2!)
        const mat = VehicleGenerator._getVehicleMaterial(0xf4f6f8);
        const cW = 1.92 * S; const cD = 4.92 * S;
        const chassisY = 0.70 * S;

        // Sculpted Volvo V90CC silhouette: long stately hood, raked windshield, long estate roof, sporty angled rear glass
        const bodyGeo = createSculptedProfileGeo([
            [-2.42 * S, 0.38 * S], // Rear Cross Country skid plate
            [ 2.42 * S, 0.36 * S], // Front Cross Country skid plate
            [ 2.46 * S, 0.84 * S], // Upright Volvo front grille
            [ 2.32 * S, 0.98 * S], // Hood nose
            [ 1.02 * S, 1.08 * S], // Base of windshield
            [ 0.36 * S, 1.58 * S], // Roof front
            [-1.72 * S, 1.55 * S], // Estate roof spoiler
            [-2.34 * S, 1.06 * S], // Rear tailgate beltline
            [-2.46 * S, 0.78 * S], // Rear bumper
        ], cW);
        const bodyMesh = new THREE.Mesh(bodyGeo, mat);
        bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
        chassis.add(bodyMesh);

        // Cross Country matte-black lower cladding, upright Volvo grille + chrome diagonal slash, LED bar in lower bumper
        const silverMat = getRimMaterial(false);
        VehicleGenerator._addPart(chassis, cW * 1.02, 0.14 * S, 4.65 * S, 0, 0.40 * S, 0, MATERIALS.blackMetal);
        VehicleGenerator._addPart(chassis, cW * 0.56, 0.34 * S, 0.08 * S, 0, 0.70 * S, 2.46 * S, MATERIALS.blackMetal);
        // Iconic Volvo diagonal chrome grille bar
        const slash = new THREE.Mesh(SHARED_GEOMETRIES.box, silverMat);
        slash.scale.set(0.06 * S, 0.44 * S, 0.05 * S);
        slash.position.set(0, 0.70 * S, 2.49 * S);
        slash.rotation.z = -0.68;
        chassis.add(slash);
        // Front bumper auxiliary LED light bar (ref #2!)
        VehicleGenerator._addPart(chassis, 0.62 * S, 0.07 * S, 0.08 * S, 0, 0.44 * S, 2.46 * S, MATERIALS.vehicleHeadlight);

        // Side mirrors (white/yellow) + roof rails
        VehicleGenerator._addPart(chassis, 0.22 * S, 0.13 * S, 0.15 * S, cW * 0.5 + 0.10 * S, 1.12 * S, 0.78 * S, mat);
        VehicleGenerator._addPart(chassis, 0.22 * S, 0.13 * S, 0.15 * S, -cW * 0.5 - 0.10 * S, 1.12 * S, 0.78 * S, mat);
        VehicleGenerator._addPart(chassis, 0.05 * S, 0.06 * S, 2.02 * S, 0.76 * S, 1.60 * S, -0.66 * S, silverMat);
        VehicleGenerator._addPart(chassis, 0.05 * S, 0.06 * S, 2.02 * S, -0.76 * S, 1.60 * S, -0.66 * S, silverMat);

        // Authentic V90CC Swedish Police side liveries (large blue/yellow blocks + crest + POLIS + 52-9110)
        const policeSideMat = getSwedishPoliceSideMat();
        const liveryL = new THREE.Mesh(new THREE.PlaneGeometry(4.20 * S, 0.62 * S), policeSideMat);
        liveryL.position.set(-cW * 0.5 - 0.012 * S, 0.72 * S, -0.05 * S);
        liveryL.rotation.y = -Math.PI / 2;
        chassis.add(liveryL);

        const liveryR = new THREE.Mesh(new THREE.PlaneGeometry(4.20 * S, 0.62 * S), policeSideMat);
        liveryR.position.set(cW * 0.5 + 0.012 * S, 0.72 * S, -0.05 * S);
        liveryR.rotation.y = Math.PI / 2;
        chassis.add(liveryR);

        // Hood POLIS decal
        const hoodDecal = new THREE.Mesh(new THREE.PlaneGeometry(1.48 * S, 0.88 * S), getSwedishPoliceHoodMat());
        hoodDecal.rotation.x = -Math.PI / 2 + 0.07;
        hoodDecal.position.set(0, 1.04 * S, 1.68 * S);
        chassis.add(hoodDecal);

        // Flush raked windshield, rear tailgate window & 3-pane side windows following A-pillar & C-pillar slopes!
        addSlopedWindow(chassis, cW * 0.84, 1.02 * S, 1.09 * S, 0.38 * S, 1.56 * S, 1);
        addSlopedWindow(chassis, cW * 0.82, -2.30 * S, 1.07 * S, -1.74 * S, 1.53 * S, -1);

        const pWinYBot = 1.12 * S;
        const pWinYTop = 1.48 * S;
        // Left side (-X, rotY = -PI/2 -> local +X = world +Z)
        const polWinFrontL = new THREE.Mesh(createSlantedSideGeo([
            [-0.22 * S, pWinYBot],
            [ 0.88 * S, pWinYBot],
            [ 0.42 * S, pWinYTop],
            [-0.22 * S, pWinYTop],
        ], -0.22 * S, 0.88 * S, pWinYBot, pWinYTop), MATERIALS.vehicleWindow);
        polWinFrontL.position.set(-cW * 0.5 - 0.016 * S, 0, 0);
        polWinFrontL.rotation.y = -Math.PI / 2;
        chassis.add(polWinFrontL);

        const polWinMidL = new THREE.Mesh(createSlantedSideGeo([
            [-1.14 * S, pWinYBot],
            [-0.30 * S, pWinYBot],
            [-0.30 * S, pWinYTop],
            [-1.14 * S, pWinYTop],
        ], -1.14 * S, -0.30 * S, pWinYBot, pWinYTop), MATERIALS.vehicleWindow);
        polWinMidL.position.set(-cW * 0.5 - 0.016 * S, 0, 0);
        polWinMidL.rotation.y = -Math.PI / 2;
        chassis.add(polWinMidL);

        const polWinRearL = new THREE.Mesh(createSlantedSideGeo([
            [-2.14 * S, pWinYBot],
            [-1.22 * S, pWinYBot],
            [-1.22 * S, pWinYTop],
            [-1.72 * S, pWinYTop],
        ], -2.14 * S, -1.22 * S, pWinYBot, pWinYTop), MATERIALS.vehicleWindow);
        polWinRearL.position.set(-cW * 0.5 - 0.016 * S, 0, 0);
        polWinRearL.rotation.y = -Math.PI / 2;
        chassis.add(polWinRearL);

        // Right side (+X, rotY = +PI/2 -> local -X = world +Z)
        const polWinFrontR = new THREE.Mesh(createSlantedSideGeo([
            [-0.88 * S, pWinYBot],
            [ 0.22 * S, pWinYBot],
            [ 0.22 * S, pWinYTop],
            [-0.42 * S, pWinYTop],
        ], -0.88 * S, 0.22 * S, pWinYBot, pWinYTop), MATERIALS.vehicleWindow);
        polWinFrontR.position.set(cW * 0.5 + 0.016 * S, 0, 0);
        polWinFrontR.rotation.y = Math.PI / 2;
        chassis.add(polWinFrontR);

        const polWinMidR = new THREE.Mesh(createSlantedSideGeo([
            [ 0.30 * S, pWinYBot],
            [ 1.14 * S, pWinYBot],
            [ 1.14 * S, pWinYTop],
            [ 0.30 * S, pWinYTop],
        ], 0.30 * S, 1.14 * S, pWinYBot, pWinYTop), MATERIALS.vehicleWindow);
        polWinMidR.position.set(cW * 0.5 + 0.016 * S, 0, 0);
        polWinMidR.rotation.y = Math.PI / 2;
        chassis.add(polWinMidR);

        const polWinRearR = new THREE.Mesh(createSlantedSideGeo([
            [ 1.22 * S, pWinYBot],
            [ 2.14 * S, pWinYBot],
            [ 1.72 * S, pWinYTop],
            [ 1.22 * S, pWinYTop],
        ], 1.22 * S, 2.14 * S, pWinYBot, pWinYTop), MATERIALS.vehicleWindow);
        polWinRearR.position.set(cW * 0.5 + 0.016 * S, 0, 0);
        polWinRearR.rotation.y = Math.PI / 2;
        chassis.add(polWinRearR);

        // Swedish police plates (MLB 090 from ref #2!)
        const plateMat = getSwedishPlateMaterial('MLB 090');
        VehicleGenerator._addPart(chassis, 0.56 * S, 0.14 * S, 0.03 * S, 0, 0.50 * S, 2.48 * S, plateMat);
        VehicleGenerator._addPart(chassis, 0.56 * S, 0.14 * S, 0.03 * S, 0, 0.78 * S, -2.47 * S, plateMat);

        VehicleGenerator._addTires(root, 4, 0.40 * S, 0.35 * S, 0.97 * S, 1.54 * S, -1.48 * S);
        VehicleGenerator._addSirens(chassis, root, 0, 1.58 * S, -0.18 * S, true);
        VehicleGenerator._addLights(chassis, root, cW, 0.52 * S, cD, chassisY);
        VehicleGenerator._addBrakeLights(chassis, root, cW, 0.52 * S, cD, chassisY + 0.10 * S);

        if (addSnow) VehicleGenerator._addSnow(chassis, 1.52 * S, 0.06 * S, 1.85 * S, 0, 1.60 * S, -0.75 * S);

        return VehicleGenerator._finalize(root);
    },

    createAmbulance: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        // Authentic Swedish VGR Mercedes Sprinter Ambulance (ref #1!)
        const mat = MATERIALS.vehicleAmbulanceYellow;
        const darkBumper = MATERIALS.blackMetal;
        const silverMat = getRimMaterial(false);
        const cW = 2.18 * S; const cD = 5.56 * S;
        const chassisY = 0.88 * S;

        // Sculpted high-roof Sprinter van silhouette: short sloped hood, tall raked windshield, high aero roof, vertical rear doors!
        const bodyGeo = createSculptedProfileGeo([
            [-2.74 * S, 0.44 * S], // Rear lower step
            [ 2.74 * S, 0.42 * S], // Front matte bumper bottom
            [ 2.80 * S, 0.98 * S], // Upright Sprinter grille
            [ 2.52 * S, 1.24 * S], // Short hood nose
            [ 1.72 * S, 1.38 * S], // Base of steep Sprinter windshield
            [ 1.05 * S, 2.38 * S], // Top of windshield / integrated blue lightbar visor
            [-2.62 * S, 2.42 * S], // High roof rear edge
            [-2.76 * S, 2.26 * S], // Rear roof corner
            [-2.78 * S, 0.60 * S], // Rear vertical doors
        ], cW);
        const bodyMesh = new THREE.Mesh(bodyGeo, mat);
        bodyMesh.castShadow = true; bodyMesh.receiveShadow = true;
        chassis.add(bodyMesh);

        // Matte charcoal Sprinter front bumper + grille + bumper LED extraljus bar + silver side step boards!
        VehicleGenerator._addPart(chassis, cW * 1.03, 0.42 * S, 0.34 * S, 0, 0.62 * S, 2.66 * S, darkBumper);
        VehicleGenerator._addPart(chassis, cW * 0.64, 0.38 * S, 0.10 * S, 0, 0.98 * S, 2.78 * S, darkBumper);
        VehicleGenerator._addPart(chassis, 0.68 * S, 0.09 * S, 0.10 * S, 0, 0.78 * S, 2.84 * S, MATERIALS.vehicleHeadlight);
        // Silver side running boards + rear step bumper
        VehicleGenerator._addPart(chassis, 0.18 * S, 0.08 * S, 2.75 * S, cW * 0.5 + 0.06 * S, 0.44 * S, -0.35 * S, silverMat);
        VehicleGenerator._addPart(chassis, 0.18 * S, 0.08 * S, 2.75 * S, -cW * 0.5 - 0.06 * S, 0.44 * S, -0.35 * S, silverMat);
        VehicleGenerator._addPart(chassis, cW * 1.02, 0.24 * S, 0.36 * S, 0, 0.52 * S, -2.82 * S, darkBumper);

        // Tall Sprinter side mirrors
        VehicleGenerator._addPart(chassis, 0.24 * S, 0.34 * S, 0.16 * S, cW * 0.5 + 0.12 * S, 1.56 * S, 1.48 * S, darkBumper);
        VehicleGenerator._addPart(chassis, 0.24 * S, 0.34 * S, 0.16 * S, -cW * 0.5 - 0.12 * S, 1.56 * S, 1.48 * S, darkBumper);

        // Authentic VGR Swedish Ambulance full-flank livery clipped cleanly along the slanted A-pillar & windshield!
        const halfW = 2.225 * S;
        const halfH = 0.91 * S;
        const frontBotX = 2.14 * S;  // z = +1.72*S (base of windshield)
        const frontTopX = 1.47 * S;  // z = +1.05*S (top of windshield)
        const beltY = -0.06 * S;     // y = 1.38*S (hood/windshield junction)

        const ambSideGeoL = createSlantedSideGeo([
            [-halfW, -halfH],
            [ frontBotX, -halfH],
            [ frontBotX, beltY],
            [ frontTopX, halfH],
            [-halfW, halfH],
        ], -halfW, halfW, -halfH, halfH);
        const ambSideL = new THREE.Mesh(ambSideGeoL, getSwedishAmbulanceSideMat(false));
        ambSideL.position.set(-cW * 0.5 - 0.012 * S, 1.44 * S, -0.42 * S);
        ambSideL.rotation.y = -Math.PI / 2;
        chassis.add(ambSideL);

        const ambSideGeoR = createSlantedSideGeo([
            [-frontBotX, -halfH],
            [ halfW, -halfH],
            [ halfW, halfH],
            [-frontTopX, halfH],
            [-frontBotX, beltY],
        ], -halfW, halfW, -halfH, halfH);
        const ambSideR = new THREE.Mesh(ambSideGeoR, getSwedishAmbulanceSideMat(true));
        ambSideR.position.set(cW * 0.5 + 0.012 * S, 1.44 * S, -0.42 * S);
        ambSideR.rotation.y = Math.PI / 2;
        chassis.add(ambSideR);

        // Hood twin red stripes + blue Star of Life + 3 51 9330 (ref #1!)
        const ambHood = new THREE.Mesh(new THREE.PlaneGeometry(1.75 * S, 0.82 * S), getSwedishAmbulanceHoodMat());
        ambHood.rotation.x = -Math.PI / 2 + 0.18;
        ambHood.position.set(0, 1.33 * S, 2.12 * S);
        chassis.add(ambHood);

        // Roof red cross
        const cross = createSignMesh("✚", 1.75 * S, 1.75 * S, '#dc2626', '#ffffff');
        cross.position.set(0, 2.43 * S, -0.95 * S);
        cross.rotation.x = -Math.PI / 2;
        chassis.add(cross);

        // Flush raked Sprinter windshield + slanted cab door windows matching A-pillar + rear twin door windows
        addSlopedWindow(chassis, cW * 0.86, 1.72 * S, 1.42 * S, 1.07 * S, 2.34 * S, 1);
        // Slanted cab door windows (trapezoid following the A-pillar slope!)
        const cabWinL = new THREE.Mesh(createSlantedSideGeo([
            [0.64 * S, 1.46 * S],
            [1.62 * S, 1.46 * S],
            [1.14 * S, 2.18 * S],
            [0.64 * S, 2.18 * S],
        ], 0.64 * S, 1.62 * S, 1.46 * S, 2.18 * S), MATERIALS.vehicleWindow);
        cabWinL.position.set(-cW * 0.5 - 0.022 * S, 0, 0);
        cabWinL.rotation.y = -Math.PI / 2;
        chassis.add(cabWinL);

        const cabWinR = new THREE.Mesh(createSlantedSideGeo([
            [-1.62 * S, 1.46 * S],
            [-0.64 * S, 1.46 * S],
            [-0.64 * S, 2.18 * S],
            [-1.14 * S, 2.18 * S],
        ], -1.62 * S, -0.64 * S, 1.46 * S, 2.18 * S), MATERIALS.vehicleWindow);
        cabWinR.position.set(cW * 0.5 + 0.022 * S, 0, 0);
        cabWinR.rotation.y = Math.PI / 2;
        chassis.add(cabWinR);
        VehicleGenerator._addWindow(chassis, 0.80 * S, 0.68 * S, 0.05 * S, 0.48 * S, 1.86 * S, -2.79 * S);
        VehicleGenerator._addWindow(chassis, 0.80 * S, 0.68 * S, 0.05 * S, -0.48 * S, 1.86 * S, -2.79 * S);
        VehicleGenerator._addPart(chassis, 0.06 * S, 1.75 * S, 0.05 * S, 0, 1.45 * S, -2.79 * S, darkBumper);

        // Swedish plate XOL 61P (ref #1!)
        const plateMat = getSwedishPlateMaterial('XOL 61P');
        VehicleGenerator._addPart(chassis, 0.58 * S, 0.15 * S, 0.03 * S, 0, 0.56 * S, 2.84 * S, plateMat);
        VehicleGenerator._addPart(chassis, 0.58 * S, 0.15 * S, 0.03 * S, 0, 0.88 * S, -2.80 * S, plateMat);

        VehicleGenerator._addTires(root, 4, 0.44 * S, 0.40 * S, 1.10 * S, 1.74 * S, -1.68 * S);
        // Integrated aero blue/red roof lightbar at front brow of Sprinter roof!
        VehicleGenerator._addSirens(chassis, root, 0, 2.38 * S, 0.85 * S, true);
        VehicleGenerator._addLights(chassis, root, cW, 0.62 * S, cD, chassisY + 0.12 * S);
        VehicleGenerator._addBrakeLights(chassis, root, cW, 0.62 * S, cD, chassisY + 0.12 * S);

        return VehicleGenerator._finalize(root);
    },

    createBus: (colorOverride?: number, addSnow: boolean = true, destructible: boolean = false) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        // Iconic Västtrafik Volvo city bus (bright cyan-blue #26a0de)
        const busBlue = colorOverride ?? 0x26a0de;
        const mat = VehicleGenerator._getVehicleMaterial(busBlue);
        const blackTrimMat = MATERIALS.blackMetal;
        const chromeMat = MATERIALS.steel;
        const orangeDoorMat = VehicleGenerator._getVehicleMaterial(0xd9621e);
        const yellowAccentMat = VehicleGenerator._getVehicleMaterial(0xe8c41c);
        const vtTex = getVasttrafikTextures();

        const cW = 3.5 * S;
        const cH = 2.55 * S;
        const cD = 12.0 * S;
        const groundClearance = 0.42 * S;
        const chassisY = groundClearance + (cH / 2);
        const bottomY = groundClearance;
        const topY = groundClearance + cH;
        const frontZ = cD / 2;
        const curbX = -(cW / 2) - 0.015 * S;
        const winY = chassisY + 0.34 * S;
        const winH = 1.28 * S;

        // Optional destructible component grouping (for Sector 0 bus explosion: actual bus parts fly apart!)
        const destructibleParts: THREE.Group[] = [];
        const partMap: Record<string, { group: THREE.Group; ox: number; oy: number; oz: number }> = {};

        const definePart = (key: string, ox: number, oy: number, oz: number, weight = 60, bouncy = 0.22, isTire = false) => {
            if (!destructible) return;
            const g = new THREE.Group();
            g.name = `bus_part_${key}`;
            g.position.set(ox, oy, oz);
            g.userData.origPos = new THREE.Vector3(ox, oy, oz);
            g.userData.origQuat = new THREE.Quaternion();
            g.userData.weight = weight;
            g.userData.bouncy = bouncy;
            g.userData.isTire = isTire;
            chassis.add(g);
            destructibleParts.push(g);
            partMap[key] = { group: g, ox, oy, oz };
        };

        if (destructible) {
            definePart('chassis_floor', 0, bottomY + 0.16 * S, 0, 88, 0.14);
            definePart('roof_panel', 0, topY - 0.08 * S, 0, 58, 0.22);
            definePart('roof_hvac', 0, topY + 0.16 * S, -0.8 * S, 48, 0.26);
            definePart('front_fascia', 0, chassisY, frontZ - 0.15 * S, 64, 0.20);
            definePart('rear_wall', 0, chassisY, -frontZ + 0.15 * S, 64, 0.20);
            definePart('curb_front', -cW * 0.46, chassisY, 4.4 * S, 52, 0.25);
            definePart('curb_mid', -cW * 0.46, chassisY, 0.8 * S, 52, 0.25);
            definePart('curb_rear', -cW * 0.46, chassisY, -3.5 * S, 58, 0.22);
            definePart('driver_front', cW * 0.46, chassisY, 2.8 * S, 58, 0.22);
            definePart('driver_rear', cW * 0.46, chassisY, -3.0 * S, 58, 0.22);
            definePart('mirror_right', -(cW / 2 + 0.18 * S), topY - 0.48 * S, frontZ + 0.24 * S, 28, 0.36);
            definePart('mirror_left', (cW / 2 + 0.18 * S), topY - 0.48 * S, frontZ + 0.24 * S, 28, 0.36);
        }

        const addBoxTo = (key: string, w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
            const p = partMap[key];
            if (p) {
                return VehicleGenerator._addPart(p.group, w, h, d, x - p.ox, y - p.oy, z - p.oz, m);
            }
            return VehicleGenerator._addPart(chassis, w, h, d, x, y, z, m);
        };
        const addWinTo = (key: string, w: number, h: number, d: number, x: number, y: number, z: number) => {
            const p = partMap[key];
            if (p) {
                return VehicleGenerator._addWindow(p.group, w, h, d, x - p.ox, y - p.oy, z - p.oz);
            }
            return VehicleGenerator._addWindow(chassis, w, h, d, x, y, z);
        };
        const addMeshTo = (key: string, mesh: THREE.Object3D, x: number, y: number, z: number) => {
            const p = partMap[key];
            if (p) {
                mesh.position.set(x - p.ox, y - p.oy, z - p.oz);
                p.group.add(mesh);
            } else {
                mesh.position.set(x, y, z);
                chassis.add(mesh);
            }
            return mesh;
        };

        // 1. Main Västtrafik blue shell: modular walls/floor/roof when destructible, solid block when static
        if (destructible) {
            // Heavy floor slab
            addBoxTo('chassis_floor', cW - 0.1 * S, 0.28 * S, cD - 0.1 * S, 0, bottomY + 0.14 * S, 0, blackTrimMat);
            // Roof slab + roof crown
            addBoxTo('roof_panel', cW, 0.24 * S, cD, 0, topY - 0.16 * S, 0, mat);
            addBoxTo('roof_panel', cW - 0.16 * S, 0.18 * S, cD - 0.16 * S, 0, topY - 0.03 * S, 0, mat);
            // Front & rear bulkheads
            addBoxTo('front_fascia', cW, cH * 0.94, 0.35 * S, 0, chassisY - cH * 0.03, frontZ - 0.18 * S, mat);
            addBoxTo('rear_wall', cW, cH * 0.94, 0.35 * S, 0, chassisY - cH * 0.03, -frontZ + 0.18 * S, mat);
            // Curb side (-X) split into 3 recognizable sections (front door, mid doors, rear flank)
            addBoxTo('curb_front', 0.26 * S, cH * 0.92, 3.0 * S, -cW / 2 + 0.13 * S, chassisY - cH * 0.03, 4.3 * S, mat);
            addBoxTo('curb_mid', 0.26 * S, cH * 0.92, 4.2 * S, -cW / 2 + 0.13 * S, chassisY - cH * 0.03, 0.7 * S, mat);
            addBoxTo('curb_rear', 0.26 * S, cH * 0.92, 4.4 * S, -cW / 2 + 0.13 * S, chassisY - cH * 0.03, -3.6 * S, mat);
            // Driver side (+X) split into front & rear flanks
            addBoxTo('driver_front', 0.26 * S, cH * 0.92, 5.8 * S, cW / 2 - 0.13 * S, chassisY - cH * 0.03, 2.8 * S, mat);
            addBoxTo('driver_rear', 0.26 * S, cH * 0.92, 5.8 * S, cW / 2 - 0.13 * S, chassisY - cH * 0.03, -3.0 * S, mat);
        } else {
            VehicleGenerator._addPart(chassis, cW, cH * 0.94, cD, 0, chassisY - cH * 0.03, 0, mat);
            VehicleGenerator._addPart(chassis, cW - 0.16 * S, 0.20 * S, cD - 0.16 * S, 0, topY - 0.04 * S, 0, mat);
        }

        // Streamlined blue roof HVAC / AC pod along middle-rear roof
        addBoxTo('roof_hvac', 1.85 * S, 0.30 * S, 3.8 * S, 0, topY + 0.18 * S, -0.8 * S, mat);
        addBoxTo('roof_hvac', 1.65 * S, 0.14 * S, 4.2 * S, 0, topY + 0.08 * S, -0.8 * S, mat);

        // 2. Front face (+Z): black LED bezel, windshield, glowing "Västtrafik" LED, Volvo grille, wipers, headlights & plate
        addBoxTo('front_fascia', cW - 0.18 * S, 0.48 * S, 0.06 * S, 0, topY - 0.36 * S, frontZ + 0.01, blackTrimMat);
        addWinTo('front_fascia', cW - 0.22 * S, 1.24 * S, 0.06 * S, 0, chassisY + 0.10 * S, frontZ + 0.01);

        if (vtTex) {
            const ledMat = new THREE.MeshStandardMaterial({
                map: vtTex.frontLed,
                emissive: 0xff941a,
                emissiveMap: vtTex.frontLed,
                emissiveIntensity: 1.35,
                roughness: 0.25
            });
            const frontLed = new THREE.Mesh(new THREE.PlaneGeometry(2.75 * S, 0.38 * S), ledMat);
            addMeshTo('front_fascia', frontLed, 0, topY - 0.36 * S, frontZ + 0.055 * S);
        } else {
            const frontSign = createSignMesh("Västtrafik", 2.4 * S, 0.42 * S, '#ffaa00', '#000000');
            addMeshTo('front_fascia', frontSign, 0, topY - 0.36 * S, frontZ + 0.04 * S);
        }

        // Front Volvo grille panel: iconic diagonal chrome slash + silver Volvo emblem
        const grilleY = bottomY + 0.56 * S;
        const slash = new THREE.Mesh(new THREE.BoxGeometry(0.95 * S, 0.06 * S, 0.05 * S), chromeMat);
        slash.rotation.z = 0.62;
        addMeshTo('front_fascia', slash, 0, grilleY, frontZ + 0.03 * S);
        addBoxTo('front_fascia', 0.22 * S, 0.22 * S, 0.06 * S, 0, grilleY, frontZ + 0.035 * S, chromeMat);
        addBoxTo('front_fascia', 2.0 * S, 0.03 * S, 0.03 * S, 0, bottomY + 0.84 * S, frontZ + 0.02 * S, blackTrimMat);
        addBoxTo('front_fascia', 2.0 * S, 0.03 * S, 0.03 * S, 0, bottomY + 0.36 * S, frontZ + 0.02 * S, blackTrimMat);

        // Dual long black diagonal windshield wipers resting in V-shape
        for (const wx of [-0.55 * S, 0.55 * S]) {
            const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.055 * S, 1.05 * S, 0.05 * S), blackTrimMat);
            wiper.rotation.z = wx < 0 ? -0.34 : 0.34;
            addMeshTo('front_fascia', wiper, wx * 0.72, chassisY - 0.06 * S, frontZ + 0.05 * S);
        }

        // Front recessed dark headlight housings + low bumper headlights
        const hlY = bottomY + 0.56 * S;
        const hlMeshes: THREE.Mesh[] = [];
        for (const side of [-1, 1]) {
            const hx = side * (cW / 2 - 0.42 * S);
            addBoxTo('front_fascia', 0.62 * S, 0.22 * S, 0.05 * S, hx, hlY, frontZ + 0.015 * S, blackTrimMat);
            const hl = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleHeadlight);
            hl.scale.set(0.38 * S, 0.14 * S, 0.06 * S);
            hl.name = 'headlights';
            addMeshTo('front_fascia', hl, hx - side * 0.06 * S, hlY, frontZ + 0.03 * S);
            hlMeshes.push(hl);
        }
        if (!root.userData.lights) root.userData.lights = {};
        root.userData.lights.headlights = { material: MATERIALS.vehicleHeadlight, meshes: hlMeshes };

        // Swedish EU license plate ("SBA 685") centered low on front & rear bumpers
        if (vtTex) {
            const plateMat = new THREE.MeshStandardMaterial({ map: vtTex.licensePlate, roughness: 0.45, metalness: 0.1 });
            const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.85 * S, 0.21 * S), plateMat);
            addMeshTo('front_fascia', frontPlate, 0, bottomY + 0.18 * S, frontZ + 0.03 * S);
            const rearPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.85 * S, 0.21 * S), plateMat);
            rearPlate.rotation.y = Math.PI;
            addMeshTo('rear_wall', rearPlate, 0, bottomY + 0.30 * S, -frontZ - 0.03 * S);
        }

        // Tall black bus side mirrors extending forward from top front corners
        for (const side of [-1, 1]) {
            const mKey = side === -1 ? 'mirror_right' : 'mirror_left';
            const mx = side * (cW / 2 + 0.22 * S);
            addBoxTo(mKey, 0.32 * S, 0.06 * S, 0.38 * S, side * (cW / 2 + 0.08 * S), topY - 0.32 * S, frontZ + 0.16 * S, blackTrimMat);
            addBoxTo(mKey, 0.16 * S, 0.52 * S, 0.14 * S, mx, topY - 0.56 * S, frontZ + 0.30 * S, blackTrimMat);
            if (side === -1) {
                addBoxTo(mKey, 0.10 * S, 0.26 * S, 0.03 * S, mx, topY - 0.56 * S, frontZ + 0.37 * S, yellowAccentMat);
            }
        }

        // 3. Continuous flush dark-tinted side window bands + slim black mullions
        if (destructible) {
            addWinTo('driver_front', 0.05 * S, winH, 5.5 * S, (cW / 2) + 0.005 * S, winY, 2.8 * S);
            addWinTo('driver_rear', 0.05 * S, winH, 5.5 * S, (cW / 2) + 0.005 * S, winY, -3.0 * S);
            addWinTo('curb_front', 0.05 * S, winH, 2.8 * S, -(cW / 2) - 0.005 * S, winY, 4.3 * S);
            addWinTo('curb_mid', 0.05 * S, winH, 4.1 * S, -(cW / 2) - 0.005 * S, winY, 0.7 * S);
            addWinTo('curb_rear', 0.05 * S, winH, 4.3 * S, -(cW / 2) - 0.005 * S, winY, -3.6 * S);
        } else {
            VehicleGenerator._addWindow(chassis, 0.05 * S, winH, cD - 0.7 * S, (cW / 2) + 0.005 * S, winY, -0.05 * S);
            VehicleGenerator._addWindow(chassis, 0.05 * S, winH, cD - 0.7 * S, -(cW / 2) - 0.005 * S, winY, -0.05 * S);
        }

        // Slim vertical black mullions dividing the side glass panes
        for (const mz of [4.2, 2.3, -0.6, -2.5, -4.3]) {
            const dKey = mz >= 0 ? 'driver_front' : 'driver_rear';
            const cKey = mz > 2.8 ? 'curb_front' : (mz > -1.4 ? 'curb_mid' : 'curb_rear');
            addBoxTo(dKey, 0.07 * S, winH + 0.04 * S, 0.07 * S, (cW / 2) + 0.01 * S, winY, mz * S, blackTrimMat);
            addBoxTo(cKey, 0.07 * S, winH + 0.04 * S, 0.07 * S, -(cW / 2) - 0.01 * S, winY, mz * S, blackTrimMat);
        }

        // Curb side (-X): Full-height glazed front boarding door (z = +4.95*S) + yellow step edge
        addBoxTo('curb_front', 0.06 * S, cH * 0.86, 1.15 * S, curbX, chassisY - 0.05 * S, 4.95 * S, blackTrimMat);
        addWinTo('curb_front', 0.08 * S, cH * 0.78, 0.96 * S, curbX - 0.005 * S, chassisY - 0.04 * S, 4.95 * S);
        addBoxTo('curb_front', 0.08 * S, 0.06 * S, 1.05 * S, curbX - 0.005 * S, bottomY + 0.04 * S, 4.95 * S, yellowAccentMat);

        // Curb side (-X): Tall double middle exit doors (z = +0.55*S) with iconic orange vertical trim!
        const midDoorZ = 0.55 * S;
        addBoxTo('curb_mid', 0.06 * S, cH * 0.86, 1.55 * S, curbX, chassisY - 0.05 * S, midDoorZ, blackTrimMat);
        addWinTo('curb_mid', 0.08 * S, cH * 0.78, 1.38 * S, curbX - 0.005 * S, chassisY - 0.04 * S, midDoorZ);
        addBoxTo('curb_mid', 0.09 * S, cH * 0.78, 0.06 * S, curbX - 0.01 * S, chassisY - 0.04 * S, midDoorZ, orangeDoorMat);
        addBoxTo('curb_mid', 0.09 * S, 0.06 * S, 1.44 * S, curbX - 0.01 * S, chassisY + cH * 0.35, midDoorZ, orangeDoorMat);

        // Side amber LED destination sign ("Västtrafik") + side livery decals
        if (vtTex) {
            const sideLedMat = new THREE.MeshStandardMaterial({
                map: vtTex.sideLed,
                emissive: 0xff941a,
                emissiveMap: vtTex.sideLed,
                emissiveIntensity: 1.25,
                roughness: 0.25
            });
            const sideLed = new THREE.Mesh(new THREE.PlaneGeometry(1.15 * S, 0.26 * S), sideLedMat);
            sideLed.rotation.y = -Math.PI / 2;
            addMeshTo('curb_mid', sideLed, curbX - 0.03 * S, topY - 0.42 * S, 2.35 * S);

            const livMatR = new THREE.MeshStandardMaterial({ map: vtTex.sideLiveryRight, transparent: true, roughness: 0.45, depthWrite: false });
            const livRight = new THREE.Mesh(new THREE.PlaneGeometry(cD * 0.86, cH * 0.38), livMatR);
            livRight.rotation.y = -Math.PI / 2;
            addMeshTo('curb_rear', livRight, -(cW / 2) - 0.012 * S, bottomY + cH * 0.21, -0.45 * S);

            const livMatL = new THREE.MeshStandardMaterial({ map: vtTex.sideLiveryLeft, transparent: true, roughness: 0.45, depthWrite: false });
            const livLeft = new THREE.Mesh(new THREE.PlaneGeometry(cD * 0.86, cH * 0.38), livMatL);
            livLeft.rotation.y = Math.PI / 2;
            addMeshTo('driver_rear', livLeft, (cW / 2) + 0.012 * S, bottomY + cH * 0.21, -0.45 * S);
        }

        // 4. Rear face (-Z): tinted rear window, glowing "159" amber LED display, and low red taillights
        addWinTo('rear_wall', cW - 0.35 * S, 0.92 * S, 0.06 * S, 0, chassisY + 0.38 * S, -frontZ - 0.005 * S);
        if (vtTex) {
            const backLedMat = new THREE.MeshStandardMaterial({
                map: vtTex.backLed,
                emissive: 0xff941a,
                emissiveMap: vtTex.backLed,
                emissiveIntensity: 1.2,
                roughness: 0.25
            });
            const backLed = new THREE.Mesh(new THREE.PlaneGeometry(0.95 * S, 0.38 * S), backLedMat);
            backLed.rotation.y = Math.PI;
            addMeshTo('rear_wall', backLed, 0, topY - 0.34 * S, -frontZ - 0.04 * S);
        }
        const blMeshes: THREE.Mesh[] = [];
        for (const side of [-1, 1]) {
            const bl = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleBrakeLight);
            bl.scale.set(0.18 * S, 0.52 * S, 0.05 * S);
            bl.name = side < 0 ? 'brake_light_left' : 'brake_light_right';
            addMeshTo('rear_wall', bl, side * (cW / 2 - 0.24 * S), bottomY + 0.62 * S, -frontZ - 0.02 * S);
            blMeshes.push(bl);
        }
        root.userData.lights.brake = { material: MATERIALS.vehicleBrakeLight, meshes: blMeshes };

        // 5. Two-axle Volvo bus wheels with bright metallic silver rims & dark wheel wells
        const wheelR = 0.64 * S;
        const wheelW = 0.56 * S;
        const wheelX = 1.54 * S;
        const frontWheelZ = 3.55 * S;
        const rearWheelZ = -3.35 * S;

        if (destructible) {
            const wheelDefs: Array<[string, number, number]> = [
                ['wheel_fr', -wheelX, frontWheelZ],
                ['wheel_fl', wheelX, frontWheelZ],
                ['wheel_rr', -wheelX, rearWheelZ],
                ['wheel_rl', wheelX, rearWheelZ]
            ];
            for (const [wKey, wx, wz] of wheelDefs) {
                const side = wx < 0 ? -1 : 1;
                definePart(wKey, wx, wheelR, wz, 34, 0.52, true);
                const wGroup = partMap[wKey].group;
                const tire = new THREE.Mesh(SHARED_GEOMETRIES.tire16, getTireMaterial(false));
                tire.rotation.z = Math.PI / 2;
                tire.scale.set(wheelR, wheelW, wheelR);
                tire.castShadow = true;
                wGroup.add(tire);

                const hub = new THREE.Mesh(SHARED_GEOMETRIES.tire12, chromeMat);
                hub.rotation.z = Math.PI / 2;
                hub.scale.set(wheelR * 0.56, 0.08 * S, wheelR * 0.56);
                hub.position.set(side * (wheelW * 0.48), 0, 0);
                wGroup.add(hub);

                // Dark wheel arch housing attached to nearest flank
                const archKey = side < 0 ? (wz > 0 ? 'curb_front' : 'curb_rear') : (wz > 0 ? 'driver_front' : 'driver_rear');
                addBoxTo(archKey, 0.14 * S, 1.05 * S, 1.55 * S, side * (cW / 2 - 0.04 * S), wheelR + 0.08 * S, wz, blackTrimMat);
            }
            root.userData.destructibleParts = destructibleParts;
            root.userData.material = MaterialType.METAL;
            return root;
        }

        VehicleGenerator._addTires(root, 4, wheelR, wheelW, wheelX, frontWheelZ, rearWheelZ);
        for (const wz of [frontWheelZ, rearWheelZ]) {
            for (const side of [-1, 1]) {
                VehicleGenerator._addPart(chassis, 0.14 * S, 1.05 * S, 1.55 * S, side * (cW / 2 - 0.04 * S), wheelR + 0.08 * S, wz, blackTrimMat);
                const hub = new THREE.Mesh(SHARED_GEOMETRIES.tire12, chromeMat);
                hub.rotation.z = Math.PI / 2;
                hub.scale.set(wheelR * 0.56, 0.08 * S, wheelR * 0.56);
                hub.position.set(side * (wheelX + wheelW * 0.48), wheelR, wz);
                root.add(hub);
            }
        }

        if (addSnow) VehicleGenerator._addSnow(chassis, cW * 0.94, 0.14 * S, cD * 0.96, 0, topY + 0.06 * S, 0);

        return VehicleGenerator._finalize(root);
    },

    createTractor: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        // Weathered bumped red agricultural tractor enamel (Volvo BM / Massey-style!)
        const mat = VehicleGenerator._getVehicleMaterial(colorOverride ?? 0xb8221e, true);
        const darkMetal = MATERIALS.blackMetal;

        // Heavy lower iron engine block / axle beam frame
        VehicleGenerator._addPart(chassis, 0.95 * S, 0.48 * S, 2.75 * S, 0, 0.68 * S, 0.25 * S, darkMetal);
        // Front bumper counterweight
        VehicleGenerator._addPart(chassis, 1.18 * S, 0.34 * S, 0.32 * S, 0, 0.72 * S, 1.72 * S, darkMetal);

        // Long sculpted red engine hood + radiator grille + side louver vents
        const cW = 1.18 * S; const cH = 0.82 * S; const cD = 1.75 * S;
        const bonnetY = 1.26 * S;
        VehicleGenerator._addPart(chassis, cW, cH, cD, 0, bonnetY, 0.72 * S, mat);
        VehicleGenerator._addPart(chassis, cW * 0.82, cH * 0.72, 0.08 * S, 0, bonnetY, 1.61 * S, darkMetal);
        // Side cooling vents
        VehicleGenerator._addPart(chassis, 0.05 * S, 0.34 * S, 1.05 * S, cW * 0.5 + 0.01 * S, bonnetY, 0.78 * S, darkMetal);
        VehicleGenerator._addPart(chassis, 0.05 * S, 0.34 * S, 1.05 * S, -cW * 0.5 - 0.01 * S, bonnetY, 0.78 * S, darkMetal);

        // Vertical black exhaust stack + angled rain cap on right side of hood
        const stack = new THREE.Mesh(SHARED_GEOMETRIES.tire12, darkMetal);
        stack.scale.set(0.065 * S, 1.15 * S, 0.065 * S);
        stack.position.set(0.58 * S, 2.12 * S, 0.95 * S);
        stack.castShadow = true;
        chassis.add(stack);

        // Glazed 4-post ROPS safety cab with dark roof + amber rotating work beacon
        const cabH = 1.55 * S;
        const cabD = 1.38 * S;
        const cabW = 1.56 * S;
        const cabZ = -0.68 * S;
        const cabY = 1.75 * S;
        VehicleGenerator._addPart(chassis, cabW, 0.42 * S, cabD, 0, 1.18 * S, cabZ, mat); // Lower cab tub
        VehicleGenerator._addPart(chassis, cabW * 1.06, 0.14 * S, cabD * 1.08, 0, cabY + cabH * 0.5 + 0.06 * S, cabZ, darkMetal); // Roof cap
        // 4 sturdy ROPS corner pillars
        for (const px of [-cabW * 0.46, cabW * 0.46]) {
            for (const pz of [cabZ - cabD * 0.46, cabZ + cabD * 0.46]) {
                VehicleGenerator._addPart(chassis, 0.11 * S, cabH, 0.11 * S, px, cabY, pz, darkMetal);
            }
        }
        // Flush wrap-around cab glass (front, rear, left, right)
        VehicleGenerator._addWindow(chassis, cabW * 0.86, 0.98 * S, 0.05 * S, 0, cabY + 0.12 * S, cabZ + cabD * 0.5);
        VehicleGenerator._addWindow(chassis, cabW * 0.86, 0.98 * S, 0.05 * S, 0, cabY + 0.12 * S, cabZ - cabD * 0.5);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.98 * S, cabD * 0.84, cabW * 0.5, cabY + 0.12 * S, cabZ);
        VehicleGenerator._addWindow(chassis, 0.05 * S, 0.98 * S, cabD * 0.84, -cabW * 0.5, cabY + 0.12 * S, cabZ);

        // Heavy red rear mudguards / fenders arching over huge rear tires
        VehicleGenerator._addPart(chassis, 0.62 * S, 0.12 * S, 1.35 * S, 1.08 * S, 1.68 * S, -0.78 * S, mat);
        VehicleGenerator._addPart(chassis, 0.62 * S, 0.12 * S, 1.35 * S, -1.08 * S, 1.68 * S, -0.78 * S, mat);

        // Rear 3-point hitch arms + license plate
        VehicleGenerator._addPart(chassis, 0.10 * S, 0.10 * S, 0.65 * S, 0.38 * S, 0.65 * S, -1.52 * S, darkMetal);
        VehicleGenerator._addPart(chassis, 0.10 * S, 0.10 * S, 0.65 * S, -0.38 * S, 0.65 * S, -1.52 * S, darkMetal);
        VehicleGenerator._addPart(chassis, 0.50 * S, 0.14 * S, 0.03 * S, 0, 1.18 * S, cabZ - cabD * 0.5 - 0.03 * S, getSwedishPlateMaterial('TRK 404'));

        // Amber roof beacon
        const beacon = new THREE.Mesh(SHARED_GEOMETRIES.sphere, new THREE.MeshStandardMaterial({ color: 0xffaa00, emissive: 0xff7700, emissiveIntensity: 1.8 }));
        beacon.scale.setScalar(0.14 * S);
        beacon.position.set(0, cabY + cabH * 0.5 + 0.22 * S, cabZ);
        chassis.add(beacon);

        // Deep-chevron off-road bumped tires + yellow agricultural steel rims!
        const offroadTireMat = getTireMaterial(true);
        const rimMat = getRimMaterial(true);
        const addT = (isFront: boolean, tx: number, tz: number) => {
            const geo = isFront ? SHARED_GEOMETRIES.tire12 : SHARED_GEOMETRIES.tire16;
            const r = (isFront ? 0.48 : 0.84) * S;
            const w = (isFront ? 0.38 : 0.68) * S;
            const m = new THREE.Mesh(geo, offroadTireMat);
            m.rotation.z = Math.PI / 2;
            m.scale.set(r, w, r);
            m.position.set(tx * S, r, tz * S);
            m.castShadow = true;
            root.add(m);

            const rim = new THREE.Mesh(SHARED_GEOMETRIES.tire12, rimMat);
            rim.rotation.z = Math.PI / 2;
            rim.scale.set(r * 0.56, w * 1.04, r * 0.56);
            rim.position.set(tx * S, r, tz * S);
            root.add(rim);
        };

        addT(true, 0.88, 1.32); addT(true, -0.88, 1.32);
        addT(false, 1.12, -0.78); addT(false, -1.12, -0.78);

        VehicleGenerator._addLights(chassis, root, cW, cH, cD, bonnetY, 0.72 * S);
        VehicleGenerator._addBrakeLights(chassis, root, 1.56 * S, 0.42 * S, 2.75 * S, 1.18 * S);

        return VehicleGenerator._finalize(root);
    },

    createTimberTruck: (colorOverride?: number, addSnow: boolean = true) => {
        const root = new THREE.Group();
        const chassis = new THREE.Group();
        root.add(chassis);
        root.userData.chassis = chassis;

        const mat = VehicleGenerator._getVehicleMaterial(colorOverride ?? 0x3b4d3b, true);
        const darkMetal = MATERIALS.blackMetal;
        const steelMat = MATERIALS.steel || darkMetal;

        const cW = 2.6 * S; const cH = 0.78 * S; const cD = 12.0 * S;
        const groundClearance = 0.62 * S;
        const chassisY = groundClearance + (cH / 2);

        // Heavy steel chassis rails + flatbed deck
        VehicleGenerator._addPart(chassis, cW, cH * 0.65, cD, 0, chassisY, 0, darkMetal);
        VehicleGenerator._addPart(chassis, cW * 1.04, 0.34 * S, 0.32 * S, 0, groundClearance + 0.18 * S, cD * 0.5 + 0.10 * S, darkMetal);
        VehicleGenerator._addPart(chassis, cW * 1.02, 0.28 * S, 0.24 * S, 0, groundClearance + 0.16 * S, -cD * 0.5 - 0.08 * S, darkMetal);

        // Tall Scania/Volvo forestry truck cab
        const cabH = 1.95 * S;
        const cabD = 2.6 * S;
        const cabZ = 4.68 * S;
        const cabY = chassisY + (cH * 0.325) + (cabH / 2);
        VehicleGenerator._addPart(chassis, 2.46 * S, cabH, cabD, 0, cabY, cabZ, mat);
        // Slatted front radiator grille + sun visor above windshield
        VehicleGenerator._addPart(chassis, 1.92 * S, 0.75 * S, 0.10 * S, 0, chassisY + 0.62 * S, cabZ + cabD * 0.5 + 0.03 * S, darkMetal);
        VehicleGenerator._addPart(chassis, 2.48 * S, 0.16 * S, 0.34 * S, 0, cabY + cabH * 0.44, cabZ + cabD * 0.5 + 0.16 * S, darkMetal);
        // Side mirrors
        VehicleGenerator._addPart(chassis, 0.24 * S, 0.42 * S, 0.14 * S, 1.38 * S, cabY + 0.12 * S, cabZ + 0.85 * S, darkMetal);
        VehicleGenerator._addPart(chassis, 0.24 * S, 0.42 * S, 0.14 * S, -1.38 * S, cabY + 0.12 * S, cabZ + 0.85 * S, darkMetal);
        // Twin chrome vertical exhaust stacks behind cab
        for (const sx of [-1.18 * S, 1.18 * S]) {
            const stack = new THREE.Mesh(SHARED_GEOMETRIES.tire12, steelMat);
            stack.scale.set(0.08 * S, 2.2 * S, 0.08 * S);
            stack.position.set(sx, cabY + 0.35 * S, cabZ - cabD * 0.5 - 0.16 * S);
            chassis.add(stack);
        }

        // Flush cab windows
        VehicleGenerator._addWindow(chassis, 2.10 * S, 0.88 * S, 0.06 * S, 0, cabY + 0.28 * S, cabZ + cabD * 0.5 + 0.01 * S);
        VehicleGenerator._addWindow(chassis, 0.06 * S, 0.82 * S, 1.35 * S, 1.24 * S, cabY + 0.28 * S, cabZ + 0.15 * S);
        VehicleGenerator._addWindow(chassis, 0.06 * S, 0.82 * S, 1.35 * S, -1.24 * S, cabY + 0.28 * S, cabZ + 0.15 * S);

        // 4 heavy steel U-shaped log bunks ("timmerbankar") cradling the timber load!
        const bunkMat = VehicleGenerator._getVehicleMaterial(0xb42b22, true);
        for (const bz of [2.4 * S, 0.0, -2.4 * S, -4.8 * S]) {
            VehicleGenerator._addPart(chassis, cW * 1.02, 0.20 * S, 0.22 * S, 0, chassisY + 0.34 * S, bz, bunkMat);
            VehicleGenerator._addPart(chassis, 0.14 * S, 1.85 * S, 0.18 * S, cW * 0.50, chassisY + 1.25 * S, bz, bunkMat);
            VehicleGenerator._addPart(chassis, 0.14 * S, 1.85 * S, 0.18 * S, -cW * 0.50, chassisY + 1.25 * S, bz, bunkMat);
        }

        // Swedish license plates
        const plateMat = getSwedishPlateMaterial('LOG 880');
        VehicleGenerator._addPart(chassis, 0.64 * S, 0.16 * S, 0.03 * S, 0, groundClearance + 0.20 * S, cD * 0.5 + 0.28 * S, plateMat);
        VehicleGenerator._addPart(chassis, 0.64 * S, 0.16 * S, 0.03 * S, 0, groundClearance + 0.18 * S, -cD * 0.5 - 0.22 * S, plateMat);

        VehicleGenerator._addTires(root, 6, 0.60 * S, 0.52 * S, 1.28 * S, 4.5 * S, -4.5 * S, -3.0 * S, true);
        VehicleGenerator._addLights(chassis, root, cW, cH, cD, chassisY);
        VehicleGenerator._addBrakeLights(chassis, root, cW, cH, cD, chassisY);

        // Full synchronous stacked pine/spruce timber load resting cleanly inside the 4 red steel log bunks!
        const barkMat = MATERIALS.treeTrunk || new THREE.MeshStandardMaterial({ color: 0x4b3626, roughness: 0.92 });
        const cutEndMat = new THREE.MeshStandardMaterial({ color: 0xc9a87c, roughness: 0.85, userData: { isSharedAsset: true } });
        const logLen = 8.4 * S;
        const logR = 0.25 * S;
        const logCenterZ = -1.35 * S;
        const baseLogY = chassisY + 0.44 * S + logR;
        const logGeos: THREE.BufferGeometry[] = [];
        const endGeos: THREE.BufferGeometry[] = [];

        // 3 stacked rows (4 + 4 + 3 = 11 heavy logs) filling the width between the red bunks
        const rows: Array<{ count: number; yOff: number }> = [
            { count: 4, yOff: 0 },
            { count: 4, yOff: logR * 1.82 },
            { count: 3, yOff: logR * 3.64 }
        ];
        for (let r = 0; r < rows.length; r++) {
            const { count, yOff } = rows[r];
            const spacing = logR * 2.08;
            const startX = -((count - 1) * spacing) * 0.5;
            for (let k = 0; k < count; k++) {
                const lx = startX + k * spacing;
                const ly = baseLogY + yOff;
                const zJitter = ((r * 5 + k * 3) % 5 - 2) * 0.14 * S;
                const thisLen = logLen + ((k % 3) - 1) * 0.22 * S;

                const cyl = new THREE.CylinderGeometry(logR * 0.94, logR, thisLen, 8);
                cyl.rotateX(Math.PI / 2);
                cyl.translate(lx, ly, logCenterZ + zJitter);
                logGeos.push(cyl);

                // Pale freshly-sawn wood end caps on front & back of each log
                for (const dir of [-1, 1]) {
                    const cap = new THREE.CylinderGeometry(logR * 0.86, logR * 0.86, 0.04 * S, 8);
                    cap.rotateX(Math.PI / 2);
                    cap.translate(lx, ly, logCenterZ + zJitter + dir * (thisLen * 0.5 + 0.01 * S));
                    endGeos.push(cap);
                }
            }
        }
        const mergedLogs = BufferGeometryUtils.mergeGeometries(logGeos, false);
        for (let i = 0; i < logGeos.length; i++) logGeos[i].dispose();
        if (mergedLogs) {
            const logsMesh = new THREE.Mesh(mergedLogs, barkMat);
            logsMesh.castShadow = true;
            logsMesh.receiveShadow = true;
            chassis.add(logsMesh);
        }
        const mergedEnds = BufferGeometryUtils.mergeGeometries(endGeos, false);
        for (let i = 0; i < endGeos.length; i++) endGeos[i].dispose();
        if (mergedEnds) {
            const endsMesh = new THREE.Mesh(mergedEnds, cutEndMat);
            chassis.add(endsMesh);
        }

        return VehicleGenerator._finalize(root);
    },

    createVehicle: (type: VehicleID = VehicleID.STATION_WAGON, colorOverride?: number, addSnow: boolean = true): THREE.Group => {
        if (type === VehicleID.POLICE) return VehicleGenerator.createPoliceCar(colorOverride, addSnow);
        if (type === VehicleID.AMBULANCE) return VehicleGenerator.createAmbulance(colorOverride, addSnow);
        if (type === VehicleID.BUS) return VehicleGenerator.createBus(colorOverride, addSnow);
        if (type === VehicleID.TRACTOR) return VehicleGenerator.createTractor(colorOverride, addSnow);
        if (type === VehicleID.TIMBER_TRUCK) return VehicleGenerator.createTimberTruck(colorOverride, addSnow);
        if (type === VehicleID.SEDAN) return VehicleGenerator.createSedan(colorOverride, addSnow);
        return VehicleGenerator.createStationWagon(colorOverride, addSnow);
    },

    // --- INTERNAL HELPERS ---

    _getVehicleMaterial: (color: number, offroadBump: boolean = false) => {
        const key = offroadBump ? (color + 0x1000000) : color;
        if (!vehicleBodyCache[key]) {
            const mat = patchWinterSnowMaterial(
                (MATERIALS.vehicleBody as THREE.MeshStandardMaterial).clone(),
                { threshold: 0.65, softness: 0.18, strength: 0.82 }
            );
            mat.color.setHex(color);
            if (offroadBump) {
                const bump = getOffroadMetalBumpTex();
                if (bump) {
                    mat.bumpMap = bump;
                    mat.bumpScale = 0.065;
                    mat.roughness = 0.72;
                }
            }
            mat.userData.isSharedAsset = true;
            vehicleBodyCache[key] = mat;
        }
        return vehicleBodyCache[key];
    },

    _addPart: (group: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
        const mesh = new THREE.Mesh(SHARED_GEOMETRIES.box, mat);
        mesh.scale.set(w, h, d);
        mesh.position.set(x, y, z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
        return mesh;
    },

    _addWindow: (group: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number) => {
        const mesh = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleWindow);
        mesh.scale.set(w, h, d);
        mesh.position.set(x, y, z);
        group.add(mesh);
        return mesh;
    },

    _addTires: (group: THREE.Group, count: number, radius: number, width: number, x: number, z: number, rearZ: number, midZ?: number, offroad: boolean = false) => {
        const tireMat = getTireMaterial(offroad);
        const rimMat = getRimMaterial(false);
        const addT = (tx: number, tz: number) => {
            const m = new THREE.Mesh(SHARED_GEOMETRIES.tire16, tireMat);
            m.rotation.z = Math.PI / 2;
            m.scale.set(radius, width, radius);
            m.position.set(tx, radius, tz);
            m.castShadow = true;
            group.add(m);

            // Recessed metallic alloy rim / hubcap
            const rim = new THREE.Mesh(SHARED_GEOMETRIES.tire12, rimMat);
            rim.rotation.z = Math.PI / 2;
            rim.scale.set(radius * 0.56, width * 1.04, radius * 0.56);
            rim.position.set(tx, radius, tz);
            group.add(rim);
        };
        addT(x, z); addT(-x, z);
        addT(x, rearZ); addT(-x, rearZ);
        if (count === 6 && midZ !== undefined) {
            addT(x, midZ); addT(-x, midZ);
        }
    },

    _addLights: (chassis: THREE.Group, root: THREE.Group, cW: number, cH: number, cD: number, yCenter: number, zOffset: number = 0) => {
        const xOffset = (cW / 2) - (0.2 * S);
        const yPos = yCenter + (cH / 2) - (0.15 * S);
        const zPos = (cD / 2) + zOffset;

        const createL = (xPos: number) => {
            const glow = new THREE.Mesh(SHARED_GEOMETRIES.sphere, MATERIALS.vehicleHeadlight);
            glow.scale.setScalar(0.15 * S);
            glow.position.set(xPos, yPos, zPos);
            glow.name = 'headlights';
            chassis.add(glow);
            return glow;
        };

        const left = createL(-xOffset);
        const right = createL(xOffset);

        if (!root.userData.lights) root.userData.lights = {};
        root.userData.lights.headlights = { material: MATERIALS.vehicleHeadlight, meshes: [left, right] };
    },

    _addBrakeLights: (chassis: THREE.Group, root: THREE.Group, cW: number, cH: number, cD: number, yCenter: number) => {
        const xOffset = (cW / 2) - (0.3 * S);
        const yPos = yCenter + (cH / 2) - (0.15 * S);
        const zPos = -(cD / 2 + 0.01);

        const createL = (xPos: number) => {
            const glow = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleBrakeLight);
            glow.scale.set(0.4 * S, 0.2 * S, 0.01);
            glow.position.set(xPos, yPos, zPos);
            glow.name = xPos < 0 ? 'brake_light_left' : 'brake_light_right';
            chassis.add(glow);
            return glow;
        };

        const left = createL(-xOffset);
        const right = createL(xOffset);

        if (!root.userData.lights) root.userData.lights = {};
        root.userData.lights.brake = { material: MATERIALS.vehicleBrakeLight, meshes: [left, right] };
    },

    _addSirens: (chassis: THREE.Group, root: THREE.Group, x: number, y: number, z: number, enableBlinking: boolean = false) => {
        VehicleGenerator._addPart(chassis, 0.8 * S, 0.15 * S, 0.4 * S, x, y + 0.05 * S, z, MATERIALS.vehicleSirenBase);

        const blue = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleSirenBlue);
        blue.scale.set(0.3 * S, 0.1 * S, 0.15 * S);
        blue.position.set(x + 0.2 * S, y + 0.15 * S, z);
        blue.name = 'siren_blue';
        chassis.add(blue);

        const red = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.vehicleSirenRed);
        red.scale.set(0.3 * S, 0.1 * S, 0.15 * S);
        red.position.set(x - 0.2 * S, y + 0.15 * S, z);
        red.name = 'siren_red';
        chassis.add(red);

        if (enableBlinking) {
            root.userData.sirenOn = false;
            if (!root.userData.lights) root.userData.lights = {};
            root.userData.lights.siren = { materialBlue: MATERIALS.vehicleSirenBlue, materialRed: MATERIALS.vehicleSirenRed, blueMesh: blue, redMesh: red };
        }
    },

    _addSnow: (group: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number = 0) => {
        const snow = new THREE.Mesh(SHARED_GEOMETRIES.box, MATERIALS.snow);
        snow.scale.set(w * 1.05, h, d * 1.05);
        snow.position.set(x, y, z);
        group.add(snow);
    },

    _finalize: (root: THREE.Group) => {
        // Merge ALL unnamed static chassis meshes sharing identical material (boxes, planes, extrusions, cylinders, spheres)
        // Collapses 20-35 per-vehicle draw calls down to 1 draw call per unique material (~5-8 total).
        // Named/interactive parts (headlights, brake_light_*, siren_*) and tires stay untouched.
        const chassis = root.userData.chassis as THREE.Group | undefined;
        if (chassis) {
            const byMat = new Map<THREE.Material, THREE.Mesh[]>();
            for (let i = 0; i < chassis.children.length; i++) {
                const child = chassis.children[i];
                if (
                    child instanceof THREE.Mesh &&
                    !child.name &&
                    child.geometry &&
                    !Array.isArray(child.material)
                ) {
                    let list = byMat.get(child.material);
                    if (!list) {
                        list = [];
                        byMat.set(child.material, list);
                    }
                    list.push(child);
                }
            }

            byMat.forEach((meshes, mat) => {
                if (meshes.length < 2) return;
                const geos: THREE.BufferGeometry[] = [];
                const validMeshes: THREE.Mesh[] = [];
                let castShadow = false;
                let receiveShadow = false;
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
                    validMeshes.push(m);
                    if (m.castShadow) castShadow = true;
                    if (m.receiveShadow) receiveShadow = true;
                }
                if (geos.length < 2) {
                    for (let i = 0; i < geos.length; i++) geos[i].dispose();
                    return;
                }
                const merged = BufferGeometryUtils.mergeGeometries(geos, false);
                for (let i = 0; i < geos.length; i++) geos[i].dispose();
                if (merged) {
                    for (let i = 0; i < validMeshes.length; i++) chassis.remove(validMeshes[i]);
                    const mergedMesh = new THREE.Mesh(merged, mat);
                    mergedMesh.castShadow = castShadow;
                    mergedMesh.receiveShadow = receiveShadow;
                    chassis.add(mergedMesh);
                }
            });
        }

        // Merge static tires & hubcaps on root by material (4-6 tires -> 1 draw call, castShadow=false since chassis casts full vehicle shadow!)
        const rootByMat = new Map<THREE.Material, THREE.Mesh[]>();
        for (let i = 0; i < root.children.length; i++) {
            const child = root.children[i];
            if (child instanceof THREE.Mesh && !child.name && !Array.isArray(child.material)) {
                let list = rootByMat.get(child.material);
                if (!list) {
                    list = [];
                    rootByMat.set(child.material, list);
                }
                list.push(child);
            }
        }
        rootByMat.forEach((meshes, mat) => {
            if (meshes.length < 2) return;
            const geos: THREE.BufferGeometry[] = [];
            for (let i = 0; i < meshes.length; i++) {
                const m = meshes[i];
                m.updateMatrix();
                const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
                if (!g.attributes.normal) g.computeVertexNormals();
                if (!g.attributes.uv) {
                    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
                }
                g.applyMatrix4(m.matrix);
                geos.push(g);
                root.remove(m);
            }
            const merged = BufferGeometryUtils.mergeGeometries(geos, false);
            for (let i = 0; i < geos.length; i++) geos[i].dispose();
            if (merged) {
                const mergedMesh = new THREE.Mesh(merged, mat);
                mergedMesh.castShadow = false;
                mergedMesh.receiveShadow = true;
                root.add(mergedMesh);
            }
        });

        root.userData.material = MaterialType.METAL;
        return root;
    }
};
