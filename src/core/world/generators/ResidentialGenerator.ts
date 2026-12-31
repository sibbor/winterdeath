import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MATERIALS } from '../../../utils/assets';
import { patchWinterSnowMaterial } from '../../../utils/assets/materials_snow';
import { MaterialType } from '../../../content/environment';
import { GeneratorUtils } from './GeneratorUtils';

// ============================================================================
// PROCEDURAL SWEDISH ARCHITECTURAL TEXTURES (CACHED ONCE, ZERO-GC REUSE)
// ============================================================================

interface ResidentialTextureSet {
    mexitegel: THREE.CanvasTexture | null;
    mexitegelBump: THREE.CanvasTexture | null;
    planks: THREE.CanvasTexture | null;
    planksBump: THREE.CanvasTexture | null;
    brick: THREE.CanvasTexture | null;
    brickBump: THREE.CanvasTexture | null;
    plaster: THREE.CanvasTexture | null;
    roofTile: THREE.CanvasTexture | null;
    roofSeam: THREE.CanvasTexture | null;
}

let _resTexCache: ResidentialTextureSet | null = null;

function createTiledCanvas(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void, isColor = true, repeatX = 2, repeatY = 2): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (ctx) draw(ctx, size);
    const t = new THREE.CanvasTexture(c);
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    t.needsUpdate = true;
    return t;
}

function getResidentialTextures(): ResidentialTextureSet {
    if (_resTexCache) return _resTexCache;

    // 1. MEXITEGEL — iconic Swedish 1970s rough white/cream split-face limestone brick
    const drawMexitegel = (ctx: CanvasRenderingContext2D, s: number, bump: boolean) => {
        ctx.fillStyle = bump ? '#282828' : '#b7b3a8'; // deep recessed mortar
        ctx.fillRect(0, 0, s, s);
        let seed = 4109;
        const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
        const rows = 10;
        const cols = 4;
        const rh = s / rows;
        const cw = s / cols;
        for (let r = 0; r < rows; r++) {
            const off = (r % 2) * (cw * 0.5);
            for (let c = -1; c <= cols; c++) {
                const x = c * cw + off;
                const y = r * rh;
                const v = bump ? (175 + Math.floor(rng() * 65)) : (224 + Math.floor(rng() * 24));
                const warm = bump ? 0 : Math.floor(rng() * 8);
                ctx.fillStyle = `rgb(${v},${v - warm},${v - warm * 2})`;
                ctx.fillRect(x + 2, y + 2, cw - 4, rh - 4);
                // Chiseled split-face limestone facets
                for (let k = 0; k < 5; k++) {
                    const fx = x + 3 + rng() * (cw - 14);
                    const fy = y + 3 + rng() * (rh - 8);
                    const fv = bump ? (120 + Math.floor(rng() * 125)) : (200 + Math.floor(rng() * 48));
                    ctx.fillStyle = `rgb(${fv},${fv - (bump ? 0 : 4)},${fv - (bump ? 0 : 9)})`;
                    ctx.fillRect(fx, fy, 6 + rng() * 10, 3 + rng() * 5);
                }
            }
        }
    };

    // 2. STÅENDE TRÄPANEL (Swedish vertical locklistpanel with batten grooves)
    const drawPlanks = (ctx: CanvasRenderingContext2D, s: number, bump: boolean) => {
        ctx.fillStyle = bump ? '#c8c8c8' : '#e8e8e8';
        ctx.fillRect(0, 0, s, s);
        const stripW = 16;
        for (let x = 0; x < s; x += stripW) {
            // Raised batten (locklist)
            ctx.fillStyle = bump ? '#ffffff' : '#f4f4f4';
            ctx.fillRect(x + 2, 0, 5, s);
            // Shadow groove beside batten
            ctx.fillStyle = bump ? '#222222' : '#969696';
            ctx.fillRect(x + 7, 0, 2, s);
            ctx.fillStyle = bump ? '#383838' : '#b2b2b2';
            ctx.fillRect(x, 0, 2, s);
            // Subtle vertical wood grain
            ctx.fillStyle = bump ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0.05)';
            ctx.fillRect(x + 11, 0, 2, s);
        }
    };

    // 3. KLASSISKT TEGEL (Classic Swedish running-bond brick)
    const drawBrick = (ctx: CanvasRenderingContext2D, s: number, bump: boolean) => {
        ctx.fillStyle = bump ? '#303030' : '#a8a298';
        ctx.fillRect(0, 0, s, s);
        let seed = 9187;
        const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
        const rows = 12;
        const cols = 4;
        const rh = s / rows;
        const cw = s / cols;
        for (let r = 0; r < rows; r++) {
            const off = (r % 2) * (cw * 0.5);
            for (let c = -1; c <= cols; c++) {
                const x = c * cw + off;
                const y = r * rh;
                const v = bump ? (185 + Math.floor(rng() * 55)) : (205 + Math.floor(rng() * 42));
                ctx.fillStyle = `rgb(${v},${v},${v})`;
                ctx.fillRect(x + 2, y + 2, cw - 4, rh - 4);
            }
        }
    };

    // 4. SPRITPUTS (Swedish textured stucco plaster)
    const drawPlaster = (ctx: CanvasRenderingContext2D, s: number) => {
        ctx.fillStyle = '#e6e4de';
        ctx.fillRect(0, 0, s, s);
        let seed = 3313;
        const rng = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
        for (let i = 0; i < 1400; i++) {
            const v = 205 + Math.floor(rng() * 45);
            ctx.fillStyle = `rgba(${v},${v},${v},0.45)`;
            ctx.fillRect(rng() * s, rng() * s, 2 + rng() * 3, 2 + rng() * 3);
        }
    };

    // 5. TAKPANNOR (Swedish roof tiles)
    const drawRoofTile = (ctx: CanvasRenderingContext2D, s: number) => {
        ctx.fillStyle = '#d4d4d4';
        ctx.fillRect(0, 0, s, s);
        const rows = 8;
        const cols = 8;
        const rh = s / rows;
        const cw = s / cols;
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const x = c * cw;
                const y = r * rh;
                ctx.fillStyle = (c % 2 === 0) ? '#e5e5e5' : '#cfcfcf';
                ctx.fillRect(x + 1, y + 1, cw - 2, rh - 3);
                ctx.fillStyle = 'rgba(0,0,0,0.28)';
                ctx.fillRect(x, y + rh - 3, cw, 3);
                ctx.fillStyle = 'rgba(0,0,0,0.16)';
                ctx.fillRect(x, y, 2, rh);
            }
        }
    };

    // 6. BANDTÄCKT PLÅTTAK (Standing-seam metal roof)
    const drawRoofSeam = (ctx: CanvasRenderingContext2D, s: number) => {
        ctx.fillStyle = '#dcdcdc';
        ctx.fillRect(0, 0, s, s);
        for (let x = 0; x < s; x += 24) {
            ctx.fillStyle = '#f4f4f4';
            ctx.fillRect(x, 0, 3, s);
            ctx.fillStyle = '#8e8e8e';
            ctx.fillRect(x + 3, 0, 2, s);
        }
    };

    _resTexCache = {
        mexitegel: createTiledCanvas(256, (c, s) => drawMexitegel(c, s, false), true, 2, 2),
        mexitegelBump: createTiledCanvas(256, (c, s) => drawMexitegel(c, s, true), false, 2, 2),
        planks: createTiledCanvas(256, (c, s) => drawPlanks(c, s, false), true, 3, 1.5),
        planksBump: createTiledCanvas(256, (c, s) => drawPlanks(c, s, true), false, 3, 1.5),
        brick: createTiledCanvas(256, (c, s) => drawBrick(c, s, false), true, 2, 2),
        brickBump: createTiledCanvas(256, (c, s) => drawBrick(c, s, true), false, 2, 2),
        plaster: createTiledCanvas(256, drawPlaster, true, 2, 2),
        roofTile: createTiledCanvas(256, drawRoofTile, true, 3, 3),
        roofSeam: createTiledCanvas(256, drawRoofSeam, true, 3, 3)
    };
    return _resTexCache;
}

// ============================================================================
// SHARED MATERIAL POOL (FINITE SET -> ZERO RUNTIME SHADER RECOMPILES)
// ============================================================================

type WallStyle = 'mexitegel' | 'planks' | 'brick' | 'plaster';
type RoofStyle = 'tile' | 'seam';

const _wallMatCache = new Map<string, THREE.MeshStandardMaterial>();
const _roofMatCache = new Map<string, THREE.MeshStandardMaterial>();
let _sharedTrimWhite: THREE.MeshStandardMaterial | null = null;
let _sharedTrimDark: THREE.MeshStandardMaterial | null = null;
let _sharedPlinthMat: THREE.MeshStandardMaterial | null = null;
let _sharedDoorMats: THREE.MeshStandardMaterial[] | null = null;
let _sharedChimneyMat: THREE.MeshStandardMaterial | null = null;

function getWallMaterial(style: WallStyle, hex: number): THREE.MeshStandardMaterial {
    const key = `${style}_${hex}`;
    const cached = _wallMatCache.get(key);
    if (cached) return cached;

    const tex = getResidentialTextures();
    let mat: THREE.MeshStandardMaterial;
    if (style === 'mexitegel') {
        mat = new THREE.MeshStandardMaterial({
            color: hex,
            map: tex.mexitegel || undefined,
            bumpMap: tex.mexitegelBump || undefined,
            bumpScale: 0.22,
            roughness: 0.92,
            metalness: 0.02
        });
    } else if (style === 'planks') {
        mat = new THREE.MeshStandardMaterial({
            color: hex,
            map: tex.planks || undefined,
            bumpMap: tex.planksBump || undefined,
            bumpScale: 0.14,
            roughness: 0.84,
            metalness: 0.04
        });
    } else if (style === 'brick') {
        mat = new THREE.MeshStandardMaterial({
            color: hex,
            map: tex.brick || undefined,
            bumpMap: tex.brickBump || undefined,
            bumpScale: 0.18,
            roughness: 0.88,
            metalness: 0.03
        });
    } else {
        mat = new THREE.MeshStandardMaterial({
            color: hex,
            map: tex.plaster || undefined,
            bumpMap: tex.plaster || undefined,
            bumpScale: 0.08,
            roughness: 0.9,
            metalness: 0.02
        });
    }
    mat.userData.isSharedAsset = true;
    _wallMatCache.set(key, mat);
    return mat;
}

function getRoofMaterial(style: RoofStyle, hex: number): THREE.MeshStandardMaterial {
    const key = `${style}_${hex}`;
    const cached = _roofMatCache.get(key);
    if (cached) return cached;

    const tex = getResidentialTextures();
    const map = style === 'tile' ? tex.roofTile : tex.roofSeam;
    const mat = patchWinterSnowMaterial(new THREE.MeshStandardMaterial({
        color: hex,
        map: map || undefined,
        bumpMap: map || undefined,
        bumpScale: style === 'tile' ? 0.2 : 0.1,
        roughness: style === 'tile' ? 0.72 : 0.48,
        metalness: style === 'tile' ? 0.08 : 0.35
    }), { threshold: 0.32, softness: 0.22, strength: 0.94 });
    mat.userData.isSharedAsset = true;
    _roofMatCache.set(key, mat);
    return mat;
}

function getCommonMaterials() {
    if (!_sharedTrimWhite) {
        _sharedTrimWhite = new THREE.MeshStandardMaterial({ color: 0xefefe9, roughness: 0.68, metalness: 0.05 });
        _sharedTrimWhite.userData.isSharedAsset = true;
        _sharedTrimDark = new THREE.MeshStandardMaterial({ color: 0x26292e, roughness: 0.6, metalness: 0.22 });
        _sharedTrimDark.userData.isSharedAsset = true;
        _sharedPlinthMat = new THREE.MeshStandardMaterial({ color: 0x7e8184, roughness: 0.92, metalness: 0.04 });
        _sharedPlinthMat.userData.isSharedAsset = true;
        _sharedChimneyMat = new THREE.MeshStandardMaterial({ color: 0x45423f, roughness: 0.88, metalness: 0.12 });
        _sharedChimneyMat.userData.isSharedAsset = true;
        _sharedDoorMats = [0x1b4332, 0x7f1d1d, 0x1e3a5f, 0x4a3525, 0x2b2d30].map(c => {
            const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.58, metalness: 0.15 });
            m.userData.isSharedAsset = true;
            return m;
        });
    }
    return {
        trimWhite: _sharedTrimWhite,
        trimDark: _sharedTrimDark!,
        plinth: _sharedPlinthMat!,
        chimney: _sharedChimneyMat!,
        doors: _sharedDoorMats!
    };
}

// ============================================================================
// 24 UNIQUE SWEDISH VILLA / RESIDENTIAL BLUEPRINTS
// ============================================================================

type RoofShape = 'gable' | 'hipped' | 'mansard' | 'monopitch';
type PlanShape = 'rect' | 'l_garage' | 't_porch' | 'wing_right' | 'funkis';

export interface VillaBlueprint {
    name: string;
    wallStyle: WallStyle;
    wallColor: number;
    roofStyle: RoofStyle;
    roofColor: number;
    roofShape: RoofShape;
    plan: PlanShape;
    darkTrim?: boolean;
    hasDormer?: boolean;
    hasBalcony?: boolean;
    hasBayWindow?: boolean;
    hasPorch?: boolean;
    hasChimney?: boolean;
    doorIdx: number;
}

export const VILLA_CATALOG: readonly VillaBlueprint[] = [
    // 0: Classic 1970s White Mexitegel Villa with attached garage & black tile roof
    { name: 'Mexitegel 70-tal', wallStyle: 'mexitegel', wallColor: 0xf0ede6, roofStyle: 'tile', roofColor: 0x26292e, roofShape: 'gable', plan: 'l_garage', darkTrim: true, hasPorch: true, hasChimney: true, doorIdx: 3 },
    // 1: Iconic Falu-Red Swedish Timber Villa with white trim & terracotta tile roof
    { name: 'Faluröd Torpvilla', wallStyle: 'planks', wallColor: 0xa62c24, roofStyle: 'tile', roofColor: 0x9e3f30, roofShape: 'gable', plan: 't_porch', hasDormer: true, hasPorch: true, hasChimney: true, doorIdx: 0 },
    // 2: Classic Pale-Yellow Wooden Villa (Sekelskifte) with mansard roof & balcony
    { name: 'Gul Sekelskiftesvilla', wallStyle: 'planks', wallColor: 0xdfbe6f, roofStyle: 'tile', roofColor: 0x2c2f34, roofShape: 'mansard', plan: 'rect', hasBalcony: true, hasPorch: true, hasChimney: true, doorIdx: 0 },
    // 3: Crisp White Clapboard New England / Swedish Villa with hipped slate roof
    { name: 'Vit New England-villa', wallStyle: 'planks', wallColor: 0xeeeee8, roofStyle: 'seam', roofColor: 0x3b414a, roofShape: 'hipped', plan: 't_porch', hasDormer: true, hasPorch: true, hasChimney: true, doorIdx: 2 },
    // 4: Warm Red Brick 1960s Family Villa with hipped clay roof & bay window
    { name: 'Röd 60-tals Tegelvilla', wallStyle: 'brick', wallColor: 0xa24636, roofStyle: 'tile', roofColor: 0x282b30, roofShape: 'hipped', plan: 'l_garage', hasBayWindow: true, hasChimney: true, doorIdx: 3 },
    // 5: Cream Mexitegel Atrium/L-Villa with brown trim & dark roof
    { name: 'Krämvit Mexitegel L-villa', wallStyle: 'mexitegel', wallColor: 0xe6decb, roofStyle: 'tile', roofColor: 0x3d2e26, roofShape: 'hipped', plan: 'wing_right', darkTrim: true, hasPorch: true, hasChimney: true, doorIdx: 3 },
    // 6: Sage-Green Wooden Cottage Villa with white corners & mossy metal roof
    { name: 'Salviagrön Trävilla', wallStyle: 'planks', wallColor: 0x6f8569, roofStyle: 'seam', roofColor: 0x455c42, roofShape: 'gable', plan: 'rect', hasDormer: true, hasPorch: true, hasChimney: true, doorIdx: 4 },
    // 7: Modern Graphite-Grey Funkis Villa with mono-pitch roof & balcony
    { name: 'Grafitgrå Funkisvilla', wallStyle: 'planks', wallColor: 0x3d424a, roofStyle: 'seam', roofColor: 0x1e2024, roofShape: 'monopitch', plan: 'funkis', darkTrim: true, hasBalcony: true, doorIdx: 4 },
    // 8: Yellow Brick 1950s Villa with red clay tiles & porch
    { name: 'Gul 50-tals Tegelvilla', wallStyle: 'brick', wallColor: 0xd4b97c, roofStyle: 'tile', roofColor: 0xa64232, roofShape: 'gable', plan: 'rect', hasBayWindow: true, hasPorch: true, hasChimney: true, doorIdx: 1 },
    // 9: Dove-Blue Swedish Plank Villa with white trim & slate roof
    { name: 'Duvblå Trävilla', wallStyle: 'planks', wallColor: 0x637d96, roofStyle: 'tile', roofColor: 0x32373e, roofShape: 'gable', plan: 't_porch', hasBalcony: true, hasPorch: true, hasChimney: true, doorIdx: 4 },
    // 10: White Stucco Funkis Villa (Modernist) with mono-pitch dark roof
    { name: 'Vit Funkis Putsvilla', wallStyle: 'plaster', wallColor: 0xeeece5, roofStyle: 'seam', roofColor: 0x26292e, roofShape: 'monopitch', plan: 'funkis', darkTrim: true, hasBalcony: true, doorIdx: 4 },
    // 11: Deep Falu-Red L-Villa with attached garage & dormer
    { name: 'Faluröd Vinkelvilla', wallStyle: 'planks', wallColor: 0x9c2822, roofStyle: 'tile', roofColor: 0x25282c, roofShape: 'gable', plan: 'l_garage', hasDormer: true, hasPorch: true, hasChimney: true, doorIdx: 0 },
    // 12: Warm Ochre Stucco Townhouse Villa with hipped terracotta roof
    { name: 'Ockragul Putsvilla', wallStyle: 'plaster', wallColor: 0xd8b878, roofStyle: 'tile', roofColor: 0xad4636, roofShape: 'hipped', plan: 'rect', hasBayWindow: true, hasPorch: true, hasChimney: true, doorIdx: 0 },
    // 13: Classic White Mexitegel Two-Story with balcony & red clay roof
    { name: 'Vit Mexitegel 2-plan', wallStyle: 'mexitegel', wallColor: 0xf2f0ea, roofStyle: 'tile', roofColor: 0x9c3d2f, roofShape: 'gable', plan: 'rect', hasBalcony: true, hasPorch: true, hasChimney: true, doorIdx: 2 },
    // 14: Weathered Brown Timber Lodge Villa with dark seam roof
    { name: 'Timmerbrun Skogsvilla', wallStyle: 'planks', wallColor: 0x6e4b32, roofStyle: 'seam', roofColor: 0x242629, roofShape: 'gable', plan: 'wing_right', darkTrim: true, hasPorch: true, hasChimney: true, doorIdx: 0 },
    // 15: Pale-Grey Modern Wooden Villa with standing-seam roof & garage
    { name: 'Ljusgrå Modern Trävilla', wallStyle: 'planks', wallColor: 0xbcc2c7, roofStyle: 'seam', roofColor: 0x2c3036, roofShape: 'gable', plan: 'l_garage', hasPorch: true, hasChimney: true, doorIdx: 4 },
    // 16: Dusty Terracotta Plaster Villa with mansard slate roof
    { name: 'Terrakotta Putsvilla', wallStyle: 'plaster', wallColor: 0xc98a70, roofStyle: 'tile', roofColor: 0x3b4047, roofShape: 'mansard', plan: 't_porch', hasDormer: true, hasPorch: true, hasChimney: true, doorIdx: 0 },
    // 17: Brown Brick 1970s Villa with dark trim & attached garage
    { name: 'Brun 70-tals Tegelvilla', wallStyle: 'brick', wallColor: 0x73523e, roofStyle: 'tile', roofColor: 0x23262b, roofShape: 'gable', plan: 'l_garage', darkTrim: true, hasChimney: true, doorIdx: 3 },
    // 18: Pastel-Yellow Clapboard Villa with white porch & green metal roof
    { name: 'Ljusgul Sommarvilla', wallStyle: 'planks', wallColor: 0xe8d99b, roofStyle: 'seam', roofColor: 0x4b6947, roofShape: 'gable', plan: 't_porch', hasDormer: true, hasPorch: true, hasChimney: true, doorIdx: 0 },
    // 19: Cool Light-Grey Stucco Villa with hipped black tile roof & balcony
    { name: 'Ljusgrå Putsvilla', wallStyle: 'plaster', wallColor: 0xd0d3d6, roofStyle: 'tile', roofColor: 0x24272c, roofShape: 'hipped', plan: 'rect', hasBalcony: true, hasBayWindow: true, hasChimney: true, doorIdx: 2 },
    // 20: Red Brick Two-Story Villa with mansard roof & white corner quoins
    { name: 'Röd Mansard-tegelvilla', wallStyle: 'brick', wallColor: 0x993e30, roofStyle: 'tile', roofColor: 0x2e3238, roofShape: 'mansard', plan: 'rect', hasDormer: true, hasPorch: true, hasChimney: true, doorIdx: 0 },
    // 21: White Mexitegel Bungalow with mossy green seam roof & wing
    { name: 'Mexitegel Enplansvilla', wallStyle: 'mexitegel', wallColor: 0xedeae0, roofStyle: 'seam', roofColor: 0x475e44, roofShape: 'hipped', plan: 'wing_right', hasPorch: true, hasChimney: true, doorIdx: 1 },
    // 22: Charcoal-Black Modern Barn-Style Villa (Ladhus) with mono-pitch/gable
    { name: 'Svart Modernt Ladhus', wallStyle: 'planks', wallColor: 0x2a2d32, roofStyle: 'seam', roofColor: 0x1b1d20, roofShape: 'gable', plan: 'wing_right', darkTrim: true, hasBalcony: true, hasChimney: true, doorIdx: 3 },
    // 23: Warm Cream Plank Villa with terracotta roof, bay window & porch
    { name: 'Gräddvit Familjevilla', wallStyle: 'planks', wallColor: 0xeae1cc, roofStyle: 'tile', roofColor: 0xa64334, roofShape: 'gable', plan: 'l_garage', hasBayWindow: true, hasPorch: true, hasChimney: true, doorIdx: 1 }
];

// ============================================================================
// GEOMETRY MERGE & ARCHITECTURAL BUILDER
// ============================================================================

const mergeNormalized = (geos: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    const norm = geos.map(g => (g.index ? g.toNonIndexed() : g));
    return BufferGeometryUtils.mergeGeometries(norm, false);
};

let _autoVariantCounter = 0;

export const ResidentialGenerator = {
    getVariantCount: () => VILLA_CATALOG.length,

    /**
     * Builds one of 24 richly detailed Swedish residential villas scaled cleanly
     * to fit the caller's (width, height, depth) footprint and collider bounds.
     */
    createVilla: (
        width: number,
        height: number,
        depth: number,
        colorHint: number = 0xffffff,
        createRoof: boolean = true,
        withLights: boolean = true,
        lightProbability: number = 0.5,
        variantIndex?: number
    ): THREE.Group => {
        const group = new THREE.Group();

        // Pick deterministic or sequential unique blueprint from the 24-villa catalog
        const idx = variantIndex !== undefined
            ? ((variantIndex % VILLA_CATALOG.length) + VILLA_CATALOG.length) % VILLA_CATALOG.length
            : (_autoVariantCounter++) % VILLA_CATALOG.length;
        const bp = VILLA_CATALOG[idx];

        // Deterministic per-house PRNG for window lighting & micro-details
        let seed = (idx + 1) * 1337 + Math.round(width * 17 + depth * 31 + (colorHint & 0xff));
        const rng = () => {
            seed = (seed * 16807) % 2147483647;
            return (seed - 1) / 2147483646;
        };

        const common = getCommonMaterials();
        const wallMat = getWallMaterial(bp.wallStyle, bp.wallColor);
        const roofMat = getRoofMaterial(bp.roofStyle, bp.roofColor);
        const trimMat = bp.darkTrim ? common.trimDark : common.trimWhite;
        const doorMat = common.doors[bp.doorIdx % common.doors.length];

        const wallGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const trimGeos: THREE.BufferGeometry[] = [];
        const plinthGeos: THREE.BufferGeometry[] = [];
        const chimneyGeos: THREE.BufferGeometry[] = [];
        const litWinGeos: THREE.BufferGeometry[] = [];
        const darkWinGeos: THREE.BufferGeometry[] = [];
        const doorGeos: THREE.BufferGeometry[] = [];

        // Keep architectural proportions realistic within the caller's footprint
        const plinthH = Math.min(0.85, height * 0.12);
        const wallH = Math.max(3.2, height - plinthH);
        const isGaragePlan = bp.plan === 'l_garage' && width >= 11;
        const isWingPlan = bp.plan === 'wing_right' && width >= 11;

        // Main house body dimensions (leaves room for attached garage/wing inside total footprint!)
        const mainW = (isGaragePlan || isWingPlan) ? width * 0.68 : width * 0.94;
        const mainD = depth * 0.86;
        const mainX = (isGaragePlan || isWingPlan) ? -width * 0.14 : 0;
        const mainZ = 0;

        // 1. Concrete foundation plinth + main body
        const plinth = new THREE.BoxGeometry(mainW + 0.24, plinthH, mainD + 0.24);
        plinth.translate(mainX, plinthH * 0.5, mainZ);
        plinthGeos.push(plinth);

        const mainBody = new THREE.BoxGeometry(mainW, wallH, mainD);
        mainBody.translate(mainX, plinthH + wallH * 0.5, mainZ);
        wallGeos.push(mainBody);

        // Corner trim boards (knutbrädor) on all 4 main corners
        const cornerW = 0.26;
        for (const sx of [-1, 1]) {
            for (const sz of [-1, 1]) {
                const c = new THREE.BoxGeometry(cornerW, wallH + 0.08, cornerW);
                c.translate(mainX + sx * (mainW * 0.5 - 0.04), plinthH + wallH * 0.5, mainZ + sz * (mainD * 0.5 - 0.04));
                trimGeos.push(c);
            }
        }

        // Helper: add a white/dark framed paned window on any face
        const addWindow = (wx: number, wy: number, wz: number, rotY: number, ww = 1.25, wh = 1.45, forceDark = false) => {
            const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(wx, wy, wz);
            const frame = new THREE.BoxGeometry(ww + 0.24, wh + 0.24, 0.14);
            frame.applyMatrix4(m);
            trimGeos.push(frame);
            const sill = new THREE.BoxGeometry(ww + 0.32, 0.1, 0.22);
            sill.translate(0, -wh * 0.5 - 0.1, 0.06);
            sill.applyMatrix4(m);
            trimGeos.push(sill);

            const pane = new THREE.BoxGeometry(ww, wh, 0.19);
            pane.applyMatrix4(m);
            const isLit = withLights && !forceDark && rng() < lightProbability;
            if (isLit) litWinGeos.push(pane);
            else darkWinGeos.push(pane);

            // Cross mullions (spröjs) for non-funkis houses
            if (bp.plan !== 'funkis') {
                const mv = new THREE.BoxGeometry(0.07, wh, 0.23);
                mv.applyMatrix4(m);
                trimGeos.push(mv);
                const mh = new THREE.BoxGeometry(ww, 0.07, 0.23);
                mh.applyMatrix4(m);
                trimGeos.push(mh);
            }
        };

        // Helper: pitched gable prism + roof slabs + fascia boards (ridge along Z)
        const addGableRoof = (w: number, d: number, baseY: number, ridgeH: number, cx: number, cz: number) => {
            const s = new THREE.Shape();
            s.moveTo(-w * 0.5, 0); s.lineTo(w * 0.5, 0); s.lineTo(0, ridgeH); s.closePath();
            const gPrism = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
            gPrism.translate(cx, baseY, cz - d * 0.5);
            wallGeos.push(gPrism);

            const overX = 0.55;
            const overZ = 0.55;
            const halfW = w * 0.5 + overX;
            const angle = Math.atan2(ridgeH, w * 0.5);
            const slopeLen = Math.hypot(halfW, ridgeH + (overX / (w * 0.5)) * ridgeH);
            const fullD = d + overZ * 2;

            const l = new THREE.BoxGeometry(slopeLen, 0.24, fullD);
            l.rotateZ(angle); l.translate(cx - halfW * 0.5, baseY + ridgeH * 0.5 + 0.08, cz); roofGeos.push(l);
            const r = new THREE.BoxGeometry(slopeLen, 0.24, fullD);
            r.rotateZ(-angle); r.translate(cx + halfW * 0.5, baseY + ridgeH * 0.5 + 0.08, cz); roofGeos.push(r);

            // Fascia bargeboards (vindskivor)
            for (const fz of [cz - d * 0.5 - overZ + 0.08, cz + d * 0.5 + overZ - 0.08]) {
                const fl = new THREE.BoxGeometry(slopeLen, 0.3, 0.14);
                fl.rotateZ(angle); fl.translate(cx - halfW * 0.5, baseY + ridgeH * 0.5 + 0.02, fz); trimGeos.push(fl);
                const fr = new THREE.BoxGeometry(slopeLen, 0.3, 0.14);
                fr.rotateZ(-angle); fr.translate(cx + halfW * 0.5, baseY + ridgeH * 0.5 + 0.02, fz); trimGeos.push(fr);
            }
            // Ridge cap
            const ridge = new THREE.BoxGeometry(0.32, 0.18, fullD + 0.06);
            ridge.translate(cx, baseY + ridgeH + 0.22, cz);
            roofGeos.push(ridge);
        };

        // 2. ROOF STRUCTURE
        let actualRoofHeight = 0;
        const roofBaseY = plinthH + wallH;
        if (createRoof) {
            if (bp.roofShape === 'gable') {
                actualRoofHeight = Math.min(4.2, Math.max(2.2, mainW * 0.26));
                addGableRoof(mainW, mainD, roofBaseY, actualRoofHeight, mainX, mainZ);
                // Attic gable windows front & back
                addWindow(mainX, roofBaseY + actualRoofHeight * 0.42, mainZ + mainD * 0.5 + 0.04, 0, 0.9, 1.0, false);
                addWindow(mainX, roofBaseY + actualRoofHeight * 0.42, mainZ - mainD * 0.5 - 0.04, Math.PI, 0.9, 1.0, false);
            } else if (bp.roofShape === 'hipped') {
                actualRoofHeight = Math.min(3.8, Math.max(2.0, Math.min(mainW, mainD) * 0.28));
                const hip = new THREE.ConeGeometry(Math.SQRT1_2, actualRoofHeight, 4);
                hip.rotateY(Math.PI / 4);
                hip.scale(mainW + 1.2, 1.0, mainD + 1.2);
                hip.translate(mainX, roofBaseY + actualRoofHeight * 0.5, mainZ);
                roofGeos.push(hip);
                const eaveTrim = new THREE.BoxGeometry(mainW + 1.15, 0.24, mainD + 1.15);
                eaveTrim.translate(mainX, roofBaseY + 0.06, mainZ);
                trimGeos.push(eaveTrim);
            } else if (bp.roofShape === 'mansard') {
                actualRoofHeight = Math.min(4.6, Math.max(2.6, mainW * 0.3));
                const lowerH = actualRoofHeight * 0.58;
                const upperH = actualRoofHeight * 0.42;
                const lowerHip = new THREE.CylinderGeometry(Math.SQRT1_2 * 0.78, Math.SQRT1_2, lowerH, 4);
                lowerHip.rotateY(Math.PI / 4);
                lowerHip.scale(mainW + 1.0, 1.0, mainD + 1.0);
                lowerHip.translate(mainX, roofBaseY + lowerH * 0.5, mainZ);
                roofGeos.push(lowerHip);
                const upperHip = new THREE.ConeGeometry(Math.SQRT1_2 * 0.78, upperH, 4);
                upperHip.rotateY(Math.PI / 4);
                upperHip.scale(mainW + 1.0, 1.0, mainD + 1.0);
                upperHip.translate(mainX, roofBaseY + lowerH + upperH * 0.5, mainZ);
                roofGeos.push(upperHip);
            } else {
                // Modern mono-pitch (pulpettak / funkis)
                actualRoofHeight = 1.65;
                const pitchAngle = Math.atan2(actualRoofHeight, mainD);
                const s = new THREE.Shape();
                s.moveTo(-mainD * 0.5, 0); s.lineTo(mainD * 0.5, 0); s.lineTo(mainD * 0.5, actualRoofHeight); s.closePath();
                const wedge = new THREE.ExtrudeGeometry(s, { depth: mainW, bevelEnabled: false });
                wedge.rotateY(Math.PI / 2);
                wedge.translate(mainX - mainW * 0.5, roofBaseY, mainZ);
                wallGeos.push(wedge);

                const slab = new THREE.BoxGeometry(mainW + 0.9, 0.28, Math.hypot(mainD + 1.0, actualRoofHeight));
                slab.rotateX(-pitchAngle);
                slab.translate(mainX, roofBaseY + actualRoofHeight * 0.5 + 0.14, mainZ);
                roofGeos.push(slab);
            }
        }

        // 3. ATTACHED GARAGE OR SIDE WING (for L-garage & wing_right blueprints)
        if (isGaragePlan || isWingPlan) {
            const gW = width * 0.34;
            const gD = mainD * 0.72;
            const gH = Math.min(3.5, wallH * 0.62);
            const gX = mainX + mainW * 0.5 + gW * 0.5 - 0.15;
            const gZ = mainZ + (isGaragePlan ? mainD * 0.08 : -mainD * 0.08);

            const gPlinth = new THREE.BoxGeometry(gW + 0.16, plinthH, gD + 0.16);
            gPlinth.translate(gX, plinthH * 0.5, gZ);
            plinthGeos.push(gPlinth);

            const gBody = new THREE.BoxGeometry(gW, gH, gD);
            gBody.translate(gX, plinthH + gH * 0.5, gZ);
            wallGeos.push(gBody);

            const gRoof = new THREE.BoxGeometry(gW + 0.7, 0.28, gD + 0.7);
            gRoof.translate(gX, plinthH + gH + 0.14, gZ);
            roofGeos.push(gRoof);
            const gFascia = new THREE.BoxGeometry(gW + 0.78, 0.34, gD + 0.78);
            gFascia.translate(gX, plinthH + gH + 0.02, gZ);
            trimGeos.push(gFascia);

            if (isGaragePlan) {
                // Wide ribbed garage door extending ALL THE WAY DOWN TO THE GROUND (y = 0)
                const gdTotalH = plinthH + 2.35;
                const gdFrame = new THREE.BoxGeometry(Math.min(3.6, gW * 0.78), gdTotalH, 0.16);
                gdFrame.translate(gX, gdTotalH * 0.5, gZ + gD * 0.5 + 0.04);
                trimGeos.push(gdFrame);
                const gdPanel = new THREE.BoxGeometry(Math.min(3.3, gW * 0.7), gdTotalH - 0.12, 0.22);
                gdPanel.translate(gX, (gdTotalH - 0.12) * 0.5, gZ + gD * 0.5 + 0.06);
                doorGeos.push(gdPanel);
            } else {
                addWindow(gX, plinthH + gH * 0.55, gZ + gD * 0.5 + 0.04, 0, 1.5, 1.35);
                addWindow(gX + gW * 0.5 + 0.04, plinthH + gH * 0.55, gZ, Math.PI / 2, 1.5, 1.35);
            }
        }

        // 4. FRONT ENTRANCE PORCH (farstukvist) + COLORED FRONT DOOR + STEPS (+Z)
        const doorZ = mainZ + mainD * 0.5;
        const doorW = 1.25;
        const doorH = 2.25;
        const dFrame = new THREE.BoxGeometry(doorW + 0.26, doorH + 0.2, 0.16);
        dFrame.translate(mainX, plinthH + doorH * 0.5, doorZ + 0.04);
        trimGeos.push(dFrame);
        const dLeaf = new THREE.BoxGeometry(doorW, doorH, 0.22);
        dLeaf.translate(mainX, plinthH + doorH * 0.5, doorZ + 0.05);
        doorGeos.push(dLeaf);

        // Front stone steps
        const step1 = new THREE.BoxGeometry(2.4, plinthH * 0.9, 1.35);
        step1.translate(mainX, plinthH * 0.45, doorZ + 0.75);
        plinthGeos.push(step1);

        if (bp.hasPorch) {
            const pW = Math.min(3.6, mainW * 0.36);
            const pD = 1.85;
            const pY = plinthH + doorH + 0.45;
            const pRoofL = new THREE.BoxGeometry(pW * 0.58, 0.18, pD);
            pRoofL.rotateZ(0.32); pRoofL.translate(mainX - pW * 0.26, pY + 0.32, doorZ + pD * 0.5); roofGeos.push(pRoofL);
            const pRoofR = new THREE.BoxGeometry(pW * 0.58, 0.18, pD);
            pRoofR.rotateZ(-0.32); pRoofR.translate(mainX + pW * 0.26, pY + 0.32, doorZ + pD * 0.5); roofGeos.push(pRoofR);
            for (const px of [-pW * 0.44, pW * 0.44]) {
                const post = new THREE.BoxGeometry(0.18, pY - plinthH + 0.08, 0.18);
                post.translate(mainX + px, plinthH + (pY - plinthH) * 0.5, doorZ + pD - 0.18);
                trimGeos.push(post);
            }
        }

        // 5. WINDOWS ON ALL FOUR SIDES (1 or 2 floors depending on wallH)
        const floors = wallH >= 6.0 ? 2 : 1;
        const floorYs = floors === 2 ? [plinthH + 1.85, plinthH + wallH - 1.75] : [plinthH + wallH * 0.52];

        // Front (+Z) & Back (-Z) windows
        const numFrontCols = Math.max(2, Math.min(4, Math.floor(mainW / 3.4)));
        const stepX = (mainW - 2.4) / Math.max(1, numFrontCols - 1);
        for (let fi = 0; fi < floorYs.length; fi++) {
            const wy = floorYs[fi];
            for (let ci = 0; ci < numFrontCols; ci++) {
                const wx = mainX - (mainW - 2.4) * 0.5 + ci * stepX;
                // Skip ground-floor front window right on top of the front door
                if (!(fi === 0 && Math.abs(wx - mainX) < 1.55)) {
                    addWindow(wx, wy, mainZ + mainD * 0.5 + 0.04, 0, 1.2, 1.4);
                }
                addWindow(wx, wy, mainZ - mainD * 0.5 - 0.04, Math.PI, 1.2, 1.4);
            }
        }

        // Left (-X) & Right (+X) side windows
        const numSideCols = Math.max(2, Math.min(4, Math.floor(mainD / 4.0)));
        const stepZ = (mainD - 2.6) / Math.max(1, numSideCols - 1);
        for (let fi = 0; fi < floorYs.length; fi++) {
            const wy = floorYs[fi];
            for (let ci = 0; ci < numSideCols; ci++) {
                const wz = mainZ - (mainD - 2.6) * 0.5 + ci * stepZ;
                addWindow(mainX - mainW * 0.5 - 0.04, wy, wz, -Math.PI / 2, 1.15, 1.38);
                // Don't place ground-floor right windows inside attached garage/wing
                if (!(fi === 0 && (isGaragePlan || isWingPlan))) {
                    addWindow(mainX + mainW * 0.5 + 0.04, wy, wz, Math.PI / 2, 1.15, 1.38);
                }
            }
        }

        // 6. OPTIONAL ARCHITECTURAL ACCENTS (Dormer, Balcony, Bay Window, Chimney)
        if (bp.hasDormer && createRoof && actualRoofHeight >= 2.2) {
            const dW = 2.4;
            const dH = 1.65;
            const dD = 2.2;
            const dBody = new THREE.BoxGeometry(dW, dH, dD);
            dBody.translate(mainX, roofBaseY + dH * 0.5 + 0.2, mainZ + mainD * 0.25);
            wallGeos.push(dBody);
            const dRoof = new THREE.BoxGeometry(dW + 0.5, 0.22, dD + 0.5);
            dRoof.translate(mainX, roofBaseY + dH + 0.3, mainZ + mainD * 0.25);
            roofGeos.push(dRoof);
            addWindow(mainX, roofBaseY + dH * 0.52 + 0.15, mainZ + mainD * 0.25 + dD * 0.5 + 0.04, 0, 1.0, 1.05);
        }

        if (bp.hasBalcony && floors === 2) {
            const bW = Math.min(4.2, mainW * 0.42);
            const bD = 1.5;
            const bY = plinthH + wallH * 0.52;
            const slab = new THREE.BoxGeometry(bW, 0.22, bD);
            slab.translate(mainX, bY, doorZ + bD * 0.5);
            plinthGeos.push(slab);
            const railF = new THREE.BoxGeometry(bW, 0.95, 0.14);
            railF.translate(mainX, bY + 0.56, doorZ + bD - 0.08);
            trimGeos.push(railF);
            for (const sx of [-1, 1]) {
                const railS = new THREE.BoxGeometry(0.14, 0.95, bD);
                railS.translate(mainX + sx * (bW * 0.5 - 0.08), bY + 0.56, doorZ + bD * 0.5);
                trimGeos.push(railS);
            }
        }

        if (bp.hasBayWindow && !isGaragePlan) {
            const bwW = 1.1;
            const bwD = Math.min(3.6, mainD * 0.32);
            const bwH = Math.min(3.0, wallH * 0.55);
            const bwX = mainX - mainW * 0.5 - bwW * 0.45;
            const bwBody = new THREE.BoxGeometry(bwW, bwH, bwD);
            bwBody.translate(bwX, plinthH + bwH * 0.5, mainZ);
            wallGeos.push(bwBody);
            const bwRoof = new THREE.BoxGeometry(bwW + 0.35, 0.22, bwD + 0.35);
            bwRoof.translate(bwX, plinthH + bwH + 0.1, mainZ);
            roofGeos.push(bwRoof);
        }

        if (bp.hasChimney && createRoof) {
            // Sunk cleanly into the roof slope so the chimney NEVER floats above the roof
            const chY = roofBaseY + actualRoofHeight * 0.55;
            const ch = new THREE.BoxGeometry(0.95, 2.8, 0.95);
            ch.translate(mainX + mainW * 0.22, chY, mainZ - mainD * 0.18);
            chimneyGeos.push(ch);
            const chCap = new THREE.BoxGeometry(1.12, 0.16, 1.12);
            chCap.translate(mainX + mainW * 0.22, chY + 1.44, mainZ - mainD * 0.18);
            trimGeos.push(chCap);
        }

        // 7. MERGE INTO MINIMAL DRAW CALL BUCKETS
        const addBucket = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, receive = true) => {
            if (geos.length === 0) return;
            const merged = mergeNormalized(geos);
            if (!merged) return;
            const m = new THREE.Mesh(merged, mat);
            m.castShadow = cast;
            m.receiveShadow = receive;
            group.add(m);
            for (let i = 0; i < geos.length; i++) geos[i].dispose();
        };

        addBucket(wallGeos, wallMat);
        addBucket(roofGeos, roofMat);
        addBucket(trimGeos, trimMat, true, false);
        addBucket(plinthGeos, common.plinth);
        addBucket(chimneyGeos, common.chimney);
        addBucket(doorGeos, doorMat, false, true);
        addBucket(litWinGeos, MATERIALS.windowLit, false, false);
        addBucket(darkWinGeos, MATERIALS.windowDark, false, false);

        group.userData = {
            size: new THREE.Vector3(width, plinthH + wallH + actualRoofHeight, depth),
            material: MaterialType.CONCRETE,
            villaVariant: idx,
            villaName: bp.name
        };

        return GeneratorUtils.freeze(group);
    },

    /**
     * Returns lightweight dummy meshes covering all 4 wall shader families + 2 roof styles
     * so AssetPreloader pre-compiles every residential shader during the loading screen.
     */
    getWarmupMeshes: (): THREE.Mesh[] => {
        const box = new THREE.BoxGeometry(1, 1, 1);
        const common = getCommonMaterials();
        const mats: THREE.Material[] = [
            getWallMaterial('mexitegel', 0xf0ede6),
            getWallMaterial('planks', 0xa62c24),
            getWallMaterial('brick', 0xa24636),
            getWallMaterial('plaster', 0xeeece5),
            getRoofMaterial('tile', 0x26292e),
            getRoofMaterial('seam', 0x3b414a),
            common.trimWhite,
            common.plinth,
            common.chimney,
            common.doors[0]
        ];
        return mats.map(m => new THREE.Mesh(box, m));
    },

    /**
     * Hand-crafted Sector 0 Hero Home Villa & Authentic Garden Plot:
     * - White Mexitegel 1-story villa with dark grey concrete basement plinth, grey-blue vertical gable planks & black tile roof
     * - Exact front window & white door placement + attached grey-blue wooden garage on north gable
     * - Raised natural-timber front deck with horizontal slat railing, 4-step stairs & grill
     * - Curved gravel path around house from driveway to rear patio
     * - Raised slatted-fence greenhouse terrace with glass greenhouse, stairs, flower beds & bench
     * - Black wooden woodshed + rustic fieldstone border wall + natural stepping stones to forest path
     */
    createHomeVillaPlot: (): THREE.Group => {
        const group = new THREE.Group();
        const tex = getResidentialTextures();
        const common = getCommonMaterials();

        // Shared authentic materials
        const mexiMat = getWallMaterial('mexitegel', 0xf0ede6);
        const gableWoodMat = getWallMaterial('planks', 0x7b8890); // Grey-blue vertical gable & garage wood (Bild 5 & 7)
        const blackWoodMat = getWallMaterial('planks', 0x222427); // Black woodshed (Bild 3 & 8)
        const roofMat = getRoofMaterial('tile', 0x22252b);        // Black roof tiles (Bild 5)
        const plinthMat = new THREE.MeshStandardMaterial({ color: 0x5c6268, roughness: 0.9 });
        const timberMat = new THREE.MeshStandardMaterial({ color: 0xb89668, roughness: 0.85, metalness: 0.02 }); // Pressure-treated deck/fence wood
        const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x22252a, roughness: 0.5, metalness: 0.5 });
        const garageDoorMat = new THREE.MeshStandardMaterial({ color: 0x4d3f34, roughness: 0.78 });
        const gravelMat = new THREE.MeshStandardMaterial({ color: 0x8d8c86, roughness: 0.96 });
        const stoneMat = MATERIALS.stone;
        const aluMat = new THREE.MeshStandardMaterial({ color: 0xc8cdd2, roughness: 0.35, metalness: 0.65 });
        const glassMat = new THREE.MeshStandardMaterial({
            color: 0xbfd8e6,
            transparent: true,
            opacity: 0.38,
            roughness: 0.12,
            metalness: 0.3,
            side: THREE.DoubleSide
        });
        const warmGlowMat = new THREE.MeshBasicMaterial({ color: 0xffe099 });

        const mexiGeos: THREE.BufferGeometry[] = [];
        const gableGeos: THREE.BufferGeometry[] = [];
        const blackWoodGeos: THREE.BufferGeometry[] = [];
        const roofGeos: THREE.BufferGeometry[] = [];
        const plinthGeos: THREE.BufferGeometry[] = [];
        const timberGeos: THREE.BufferGeometry[] = [];
        const trimGeos: THREE.BufferGeometry[] = [];
        const metalGeos: THREE.BufferGeometry[] = [];
        const garageDoorGeos: THREE.BufferGeometry[] = [];
        const gravelGeos: THREE.BufferGeometry[] = [];
        const stoneGeos: THREE.BufferGeometry[] = [];
        const aluGeos: THREE.BufferGeometry[] = [];
        const glassGeos: THREE.BufferGeometry[] = [];
        const litWinGeos: THREE.BufferGeometry[] = [];
        const darkWinGeos: THREE.BufferGeometry[] = [];
        const glowGeos: THREE.BufferGeometry[] = [];

        const addHouseWin = (wx: number, wy: number, wz: number, rotY: number, ww: number, wh: number, lit: boolean) => {
            const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(wx, wy, wz);
            const frame = new THREE.BoxGeometry(ww + 0.2, wh + 0.2, 0.14); frame.applyMatrix4(m); trimGeos.push(frame);
            const sill = new THREE.BoxGeometry(ww + 0.28, 0.08, 0.24); sill.translate(0, -wh * 0.5 - 0.08, 0.06); sill.applyMatrix4(m); metalGeos.push(sill);
            const pane = new THREE.BoxGeometry(ww, wh, 0.19); pane.applyMatrix4(m);
            if (lit) litWinGeos.push(pane); else darkWinGeos.push(pane);
        };

        // =====================================================================
        // 1. MAIN MEXITEGEL VILLA (centered at local x=0, z=0 -> placed at world x=-2, z=14)
        //    Front facade faces -X (towards driveway & player spawn!)
        // =====================================================================
        const hW = 10.6; // East-West width
        const hD = 16.4; // North-South length
        const pH = 1.05; // Concrete basement plinth
        const wH = 3.05; // Mexitegel wall height
        const rH = 3.1;  // Gable roof rise

        // Concrete plinth & Mexitegel body
        const hPlinth = new THREE.BoxGeometry(hW + 0.16, pH, hD + 0.16);
        hPlinth.translate(0, pH * 0.5, 0);
        plinthGeos.push(hPlinth);

        const hBody = new THREE.BoxGeometry(hW, wH, hD);
        hBody.translate(0, pH + wH * 0.5, 0);
        mexiGeos.push(hBody);

        // Grey-blue vertical wooden gable triangles (North -Z & South +Z, Bild 5 & 7)
        const gShape = new THREE.Shape();
        gShape.moveTo(-hW * 0.5, 0); gShape.lineTo(hW * 0.5, 0); gShape.lineTo(0, rH); gShape.closePath();
        const gPrism = new THREE.ExtrudeGeometry(gShape, { depth: hD, bevelEnabled: false });
        gPrism.translate(0, pH + wH, -hD * 0.5);
        gableGeos.push(gPrism);

        // Black tiled gable roof + white fascia bargeboards + gutters/downpipes + 2 chimneys (Bild 5 & 7)
        const overX = 0.65;
        const overZ = 0.65;
        const halfW = hW * 0.5 + overX;
        const ang = Math.atan2(rH, hW * 0.5);
        const slopeLen = Math.hypot(halfW, rH + (overX / (hW * 0.5)) * rH);
        const fullD = hD + overZ * 2;
        const rL = new THREE.BoxGeometry(slopeLen, 0.24, fullD);
        rL.rotateZ(ang); rL.translate(-halfW * 0.5, pH + wH + rH * 0.5 + 0.08, 0); roofGeos.push(rL);
        const rR = new THREE.BoxGeometry(slopeLen, 0.24, fullD);
        rR.rotateZ(-ang); rR.translate(halfW * 0.5, pH + wH + rH * 0.5 + 0.08, 0); roofGeos.push(rR);
        const ridge = new THREE.BoxGeometry(0.32, 0.18, fullD + 0.04);
        ridge.translate(0, pH + wH + rH + 0.2, 0); roofGeos.push(ridge);

        for (const fz of [-hD * 0.5 - overZ + 0.08, hD * 0.5 + overZ - 0.08]) {
            const fl = new THREE.BoxGeometry(slopeLen, 0.3, 0.14);
            fl.rotateZ(ang); fl.translate(-halfW * 0.5, pH + wH + rH * 0.5 + 0.02, fz); trimGeos.push(fl);
            const fr = new THREE.BoxGeometry(slopeLen, 0.3, 0.14);
            fr.rotateZ(-ang); fr.translate(halfW * 0.5, pH + wH + rH * 0.5 + 0.02, fz); trimGeos.push(fr);
        }
        // Main chimney & small vent chimney (Bild 5 & 7)
        const chim1 = new THREE.BoxGeometry(0.95, 2.0, 0.85); chim1.translate(-0.7, pH + wH + rH + 0.3, -2.5); metalGeos.push(chim1);
        const chim2 = new THREE.BoxGeometry(0.55, 1.3, 0.55); chim2.translate(-0.5, pH + wH + rH + 0.1, 3.6); metalGeos.push(chim2);
        // Dark downpipe on front-south corner (Bild 5)
        const dp = new THREE.CylinderGeometry(0.07, 0.07, pH + wH, 6);
        dp.translate(-hW * 0.5 - 0.08, (pH + wH) * 0.5, hD * 0.5 - 0.15);
        metalGeos.push(dp);

        // Exact FRONT facade (-X) window & door placement (Bild 4, 5, 6, 7):
        // North-to-South: 2 wide living-room windows (lit!), white front door + sidelight + black lantern, 2 smaller windows
        const fX = -hW * 0.5 - 0.04;
        addHouseWin(fX, pH + 1.65, -5.2, -Math.PI / 2, 1.65, 1.45, true);
        addHouseWin(fX, pH + 1.65, -2.6, -Math.PI / 2, 1.65, 1.45, true);
        // Recessed basement window under the north living-room window (Bild 4 & 7)
        addHouseWin(fX, 0.55, -2.6, -Math.PI / 2, 1.05, 0.45, false);

        // White front door + narrow glass sidelight + black coach lamp (Bild 6)
        const fDoor = new THREE.BoxGeometry(0.18, 2.2, 1.15); fDoor.translate(fX, pH + 1.15, 0.4); trimGeos.push(fDoor);
        const fSideLight = new THREE.BoxGeometry(0.22, 1.9, 0.32); fSideLight.translate(fX, pH + 1.2, 1.18); litWinGeos.push(fSideLight);
        const lampHead = new THREE.SphereGeometry(0.14, 6, 6); lampHead.translate(fX - 0.25, pH + 2.15, 1.65); glowGeos.push(lampHead);

        // Two smaller windows south of front door (Bild 4, 6, 7)
        addHouseWin(fX, pH + 1.65, 3.2, -Math.PI / 2, 1.1, 1.35, true);
        addHouseWin(fX, pH + 1.65, 5.6, -Math.PI / 2, 1.1, 1.35, false);

        // Back facade (+X) windows (living room & patio door facing back garden)
        const bX = hW * 0.5 + 0.04;
        for (const bz of [-5.2, -2.0, 1.8, 5.2]) {
            addHouseWin(bX, pH + 1.65, bz, Math.PI / 2, 1.55, 1.45, bz < 3);
        }

        // =====================================================================
        // 2. ATTACHED GREY-BLUE WOODEN GARAGE ON NORTH GABLE (Red rectangle: full house width + extends east toward greenhouse!)
        // =====================================================================
        const gW = 19.2; // Spans from west facade (-5.3) east to +13.9 right beside greenhouse gravel passage
        const gD = 5.6;
        const gH = 3.25;
        const gX = 4.3;  // Left edge = -5.3, Right edge = +13.9
        const gZ = -hD * 0.5 - gD * 0.5 + 0.1; // North edge = -13.7, South edge = -8.1

        const gBody = new THREE.BoxGeometry(gW, gH, gD);
        gBody.translate(gX, gH * 0.5, gZ);
        gableGeos.push(gBody);
        const gRoof = new THREE.BoxGeometry(gW + 0.5, 0.26, gD + 0.5);
        gRoof.translate(gX, gH + 0.13, gZ);
        metalGeos.push(gRoof);
        // Wide dark-brown vertical-plank double garage door + narrow side door facing driveway (-X)
        const gDoor = new THREE.BoxGeometry(0.18, 2.35, 3.2);
        gDoor.translate(gX - gW * 0.5 - 0.04, 1.22, gZ + 0.2);
        garageDoorGeos.push(gDoor);
        const gSideDoor = new THREE.BoxGeometry(0.18, 2.05, 0.95);
        gSideDoor.translate(gX - gW * 0.5 - 0.04, 1.08, gZ + 2.25);
        metalGeos.push(gSideDoor);

        // =====================================================================
        // 3. RAISED FRONT TIMBER DECK WITH HORIZONTAL SLAT RAILING & WEST-FACING STAIRS (90° CCW)
        // =====================================================================
        const dkW = 3.6;
        const dkD = 6.2;
        const dkH = pH;
        const dkX = -hW * 0.5 - dkW * 0.5;
        const dkZ = 3.2;

        // Solid skirted timber deck box
        const dkBox = new THREE.BoxGeometry(dkW, dkH, dkD);
        dkBox.translate(dkX, dkH * 0.5, dkZ);
        timberGeos.push(dkBox);

        // Horizontal wooden slat privacy railing along south (+Z), north (-Z), and south half of west (-X)
        // leaving a wide stair entry opening on the north half of the west edge (-X) so you enter from the west!
        const stOpeningD = 2.6;
        const stZCenter = dkZ - dkD * 0.5 + stOpeningD * 0.5 + 0.15;
        const solidWestLen = dkD - stOpeningD - 0.15;
        const solidWestCenterZ = dkZ + dkD * 0.5 - solidWestLen * 0.5;
        for (let r = 0; r < 6; r++) {
            const ry = dkH + 0.18 + r * 0.17;
            const slatW = new THREE.BoxGeometry(0.08, 0.09, solidWestLen);
            slatW.translate(dkX - dkW * 0.5 + 0.06, ry, solidWestCenterZ);
            timberGeos.push(slatW);
            const slatS = new THREE.BoxGeometry(dkW, 0.09, 0.08);
            slatS.translate(dkX, ry, dkZ + dkD * 0.5 - 0.06);
            timberGeos.push(slatS);
            const slatN = new THREE.BoxGeometry(dkW, 0.09, 0.08);
            slatN.translate(dkX, ry, dkZ - dkD * 0.5 + 0.06);
            timberGeos.push(slatN);
        }
        // Deck corner posts
        for (const [px, pz] of [
            [dkX - dkW * 0.5 + 0.08, dkZ - dkD * 0.5 + 0.08],
            [dkX - dkW * 0.5 + 0.08, dkZ + dkD * 0.5 - 0.08],
            [dkX + dkW * 0.5 - 0.08, dkZ + dkD * 0.5 - 0.08],
            [dkX - dkW * 0.5 + 0.08, stZCenter + stOpeningD * 0.5]
        ]) {
            const post = new THREE.BoxGeometry(0.14, 1.15, 0.14);
            post.translate(px, dkH + 0.58, pz);
            timberGeos.push(post);
        }
        // Wide 4-step wooden front stairs rotated 90° CCW — descending WEST (-X) toward driveway!
        for (let s = 0; s < 4; s++) {
            const sh = dkH * ((4 - s) / 4);
            const step = new THREE.BoxGeometry(0.42, sh, stOpeningD);
            step.translate(dkX - dkW * 0.5 - 0.22 - s * 0.4, sh * 0.5, stZCenter);
            timberGeos.push(step);
        }
        // Sloped stair handrails along north & south edges of the west-facing stairs
        for (const rz of [stZCenter - stOpeningD * 0.5, stZCenter + stOpeningD * 0.5]) {
            const stRail = new THREE.BoxGeometry(2.0, 0.12, 0.12);
            stRail.rotateZ(0.55);
            stRail.translate(dkX - dkW * 0.5 - 0.85, dkH + 0.52, rz);
            timberGeos.push(stRail);
        }
        // Charcoal BBQ grill sitting on the front deck
        const grillBody = new THREE.BoxGeometry(0.9, 1.1, 0.65);
        grillBody.translate(dkX - 0.2, dkH + 0.55, dkZ + 1.4);
        metalGeos.push(grillBody);

        // =====================================================================
        // 4. GRAVEL PATHS (Yellow blueprint zones: curved around front deck & south gable,
        //    north behind garage, corridor between garage & greenhouse, and curved apron to north altan stairs!)
        // =====================================================================
        const makeGravelShape = (pts: Array<[number, number]>) => {
            const s = new THREE.Shape();
            s.moveTo(pts[0][0], -pts[0][1]);
            for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], -pts[i][1]);
            s.closePath();
            const g = new THREE.ExtrudeGeometry(s, { depth: 0.08, bevelEnabled: false });
            g.rotateX(-Math.PI / 2);
            g.translate(0, 0.01, 0);
            gravelGeos.push(g);
        };

        // 4a. Curved gravel from driveway, arcing out around front deck (-X) & south gable (+Z) right to south altan stairs
        makeGravelShape([
            [-5.3, -8.2], [-8.8, -8.2], [-9.2, -3.5], [-11.8, -0.5],
            [-11.8, 9.6], [-10.6, 11.4], [-8.6, 11.8],
            [5.3, 11.8], [5.3, 8.2], [-5.3, 8.2]
        ]);

        // 4b. North passage behind garage -> turns south between garage (+13.9) and greenhouse -> curves to north altan stairs!
        makeGravelShape([
            [-5.4, -16.2], [19.4, -16.2], [19.4, -9.2], [29.8, -9.2],
            [29.8, -7.2], [19.4, -6.8], [13.2, -5.2], [11.2, -2.0],
            [7.7, -2.0], [7.7, -8.1], [14.0, -8.1], [14.0, -13.8],
            [-5.4, -13.8]
        ]);

        // =====================================================================
        // 4b. RAISED EAST BACK PATIO / ALTAN (Green right rectangle: stepped L-shape!)
        //     - Narrow north section (width 2.4m, z: -8.1 .. -2.2)
        //     - Wide south section (width 5.2m, z: -2.2 .. +11.5)
        //     - North-facing stairs on the wide section descending onto the curved gravel courtyard!
        //     - South-west stairs descending west onto the south gravel!
        // =====================================================================
        const eaH = pH;
        const eaNarrowW = 2.4;
        const eaNarrowD = 6.0;
        const eaNarrowX = hW * 0.5 + eaNarrowW * 0.5; // 5.3 + 1.2 = 6.5
        const eaNarrowZ = -5.15;                      // -8.15 .. -2.15

        const eaWideW = 5.2;
        const eaWideD = 13.7;
        const eaWideX = hW * 0.5 + eaWideW * 0.5;     // 5.3 + 2.6 = 7.9
        const eaWideZ = 4.65;                         // -2.2 .. +11.5

        const eaDeckNarrow = new THREE.BoxGeometry(eaNarrowW, eaH, eaNarrowD);
        eaDeckNarrow.translate(eaNarrowX, eaH * 0.5, eaNarrowZ);
        timberGeos.push(eaDeckNarrow);

        const eaDeckWide = new THREE.BoxGeometry(eaWideW, eaH, eaWideD);
        eaDeckWide.translate(eaWideX, eaH * 0.5, eaWideZ);
        timberGeos.push(eaDeckWide);

        // Railings: tall vertical slats along south edge (+11.5) & south-east edge; lower railing along narrow north edge
        const tallH = 1.65;
        const lowH = 0.95;
        const eaOutX = hW * 0.5 + eaWideW - 0.08;     // 10.42
        const eaNarrowOutX = hW * 0.5 + eaNarrowW - 0.08; // 7.62
        const eaSouthZ = 11.42;

        // South edge tall privacy slats
        const eaTopS = new THREE.BoxGeometry(eaWideW, 0.1, 0.1); eaTopS.translate(eaWideX, eaH + tallH, eaSouthZ); timberGeos.push(eaTopS);
        for (let sx = hW * 0.5 + 0.35; sx <= eaOutX; sx += 0.34) {
            const sl = new THREE.BoxGeometry(0.08, tallH, 0.06);
            sl.translate(sx, eaH + tallH * 0.5, eaSouthZ);
            timberGeos.push(sl);
        }
        // Wide east outer edge (+10.42, z: -2.2 .. +11.42)
        const eaTopE = new THREE.BoxGeometry(0.1, 0.1, eaWideD);
        eaTopE.translate(eaOutX, eaH + tallH, eaWideZ);
        timberGeos.push(eaTopE);
        for (let sz = -2.1; sz <= eaSouthZ; sz += 0.36) {
            const sl = new THREE.BoxGeometry(0.06, tallH, 0.08);
            sl.translate(eaOutX, eaH + tallH * 0.5, sz);
            timberGeos.push(sl);
        }
        // Narrow north section outer edge (+7.62, z: -8.1 .. -2.2) — lower railing
        const eaTopEN = new THREE.BoxGeometry(0.1, 0.1, eaNarrowD);
        eaTopEN.translate(eaNarrowOutX, eaH + lowH, eaNarrowZ);
        timberGeos.push(eaTopEN);
        for (let sz = -8.0; sz <= -2.3; sz += 0.38) {
            const sl = new THREE.BoxGeometry(0.06, lowH, 0.08);
            sl.translate(eaNarrowOutX, eaH + lowH * 0.5, sz);
            timberGeos.push(sl);
        }

        // NORTH-FACING STAIRS on the wide section (z = -2.2, x = 7.7 .. 10.3) descending NORTH (-Z) onto the curved gravel!
        for (let s = 0; s < 4; s++) {
            const sh = eaH * ((4 - s) / 4);
            const step = new THREE.BoxGeometry(2.5, sh, 0.38);
            step.translate(9.0, sh * 0.5, -2.38 - s * 0.36);
            timberGeos.push(step);
        }

        // SOUTH-WEST STAIRS descending WEST (-X) onto the south gravel!
        const eaStairZ = hD * 0.5 + 1.65;
        for (let s = 0; s < 4; s++) {
            const sh = eaH * ((4 - s) / 4);
            const step = new THREE.BoxGeometry(0.38, sh, 2.3);
            step.translate(hW * 0.5 - 0.2 - s * 0.36, sh * 0.5, eaStairZ);
            timberGeos.push(step);
        }

        // Long wooden outdoor dining table + warm overhead string lights on the wide east altan
        const dTableTop = new THREE.BoxGeometry(1.15, 0.12, 3.6);
        dTableTop.translate(eaWideX + 0.1, eaH + 0.78, eaWideZ + 0.8);
        timberGeos.push(dTableTop);
        for (const tz of [eaWideZ - 0.5, eaWideZ + 2.1]) {
            const tLeg = new THREE.BoxGeometry(0.95, 0.75, 0.14);
            tLeg.translate(eaWideX + 0.1, eaH + 0.38, tz);
            timberGeos.push(tLeg);
        }
        for (let b = 0; b < 5; b++) {
            const bulb = new THREE.SphereGeometry(0.08, 6, 6);
            bulb.translate(eaWideX + 0.2, eaH + 2.15 - Math.sin((b / 4) * Math.PI) * 0.28, eaWideZ - 2.2 + b * 1.5);
            glowGeos.push(bulb);
        }

        // =====================================================================
        // 5. RAISED GREENHOUSE & SLATTED-FENCE TERRACE (Aligned flush against east hedge at world x = 28.5)
        // =====================================================================
        const ghX = 24.5; // East edge at local +29.6 (world x = 27.6), flush with east hedge!
        const ghZ = -12.6;
        const terrW = 10.2;
        const terrD = 7.2;
        const terrH = 0.72;

        // Raised timber retaining terrace + top gravel bed
        const terrBase = new THREE.BoxGeometry(terrW, terrH, terrD);
        terrBase.translate(ghX, terrH * 0.5, ghZ);
        timberGeos.push(terrBase);
        const terrGravel = new THREE.BoxGeometry(terrW - 0.4, 0.06, terrD - 0.4);
        terrGravel.translate(ghX, terrH + 0.03, ghZ);
        gravelGeos.push(terrGravel);
        // Gravel apron strip in front of terrace steps
        const terrApron = new THREE.BoxGeometry(terrW + 1.8, 0.06, 2.2);
        terrApron.translate(ghX, 0.03, ghZ + terrD * 0.5 + 1.1);
        gravelGeos.push(terrApron);

        // 4-step wide wooden stairs centered on the south (+Z) face of the terrace (Bild 1 & 2)
        for (let s = 0; s < 4; s++) {
            const sh = terrH * ((4 - s) / 4);
            const step = new THREE.BoxGeometry(2.6, sh, 0.36);
            step.translate(ghX - 1.2, sh * 0.5, ghZ + terrD * 0.5 + 0.18 + s * 0.34);
            timberGeos.push(step);
        }
        // Built-in wooden bench & raised flower planter boxes on the right (+X) side of stairs
        const bench = new THREE.BoxGeometry(4.2, 0.45, 0.85);
        bench.translate(ghX + 2.6, 0.225, ghZ + terrD * 0.5 + 0.42);
        timberGeos.push(bench);
        const planter = new THREE.BoxGeometry(4.2, 0.35, 1.5);
        planter.translate(ghX + 2.6, terrH + 0.18, ghZ + terrD * 0.5 - 0.85);
        timberGeos.push(planter);

        // L-shaped horizontal slatted privacy fence along north (-Z) and east (+X) edges of terrace (Bild 1 & 2)
        for (let sl = 0; sl < 9; sl++) {
            const sy = terrH + 0.22 + sl * 0.23;
            const nSlat = new THREE.BoxGeometry(terrW, 0.12, 0.08);
            nSlat.translate(ghX, sy, ghZ - terrD * 0.5 + 0.08);
            timberGeos.push(nSlat);
            const eSlat = new THREE.BoxGeometry(0.08, 0.12, terrD);
            eSlat.translate(ghX + terrW * 0.5 - 0.08, sy, ghZ);
            timberGeos.push(eSlat);
        }
        // Warm string-light bulbs along top of slatted fence & step lights (Bild 1)
        for (let lb = 0; lb < 5; lb++) {
            const bulb = new THREE.SphereGeometry(0.09, 6, 6);
            bulb.translate(ghX - 4.0 + lb * 2.0, terrH + 2.2, ghZ - terrD * 0.5 + 0.2);
            glowGeos.push(bulb);
        }

        // Aluminum & Clear Glass Gable Greenhouse sitting on the raised terrace (Bild 1 & 2)
        const ghsW = 4.6;
        const ghsD = 3.2;
        const ghsWallH = 1.85;
        const ghsPeakH = 1.05;
        const ghsX = ghX - 1.2;
        const ghsZ = ghZ - 0.8;
        const ghsY = terrH + 0.06;

        // Glass walls & gable roof panels
        const gWallBox = new THREE.BoxGeometry(ghsW, ghsWallH, ghsD);
        gWallBox.translate(ghsX, ghsY + ghsWallH * 0.5, ghsZ);
        glassGeos.push(gWallBox);
        const ghSlope = Math.hypot(ghsD * 0.5, ghsPeakH);
        const ghAng = Math.atan2(ghsPeakH, ghsD * 0.5);
        const ghRoofF = new THREE.BoxGeometry(ghsW, 0.06, ghSlope);
        ghRoofF.rotateX(ghAng); ghRoofF.translate(ghsX, ghsY + ghsWallH + ghsPeakH * 0.5, ghsZ + ghsD * 0.25); glassGeos.push(ghRoofF);
        const ghRoofB = new THREE.BoxGeometry(ghsW, 0.06, ghSlope);
        ghRoofB.rotateX(-ghAng); ghRoofB.translate(ghsX, ghsY + ghsWallH + ghsPeakH * 0.5, ghsZ - ghsD * 0.25); glassGeos.push(ghRoofB);

        // Crisp aluminum frame ribs along greenhouse edges
        for (const rx of [-ghsW * 0.5, -ghsW * 0.17, ghsW * 0.17, ghsW * 0.5]) {
            for (const rz of [-ghsD * 0.5, ghsD * 0.5]) {
                const post = new THREE.BoxGeometry(0.08, ghsWallH, 0.08);
                post.translate(ghsX + rx, ghsY + ghsWallH * 0.5, ghsZ + rz);
                aluGeos.push(post);
            }
        }
        const ghRidge = new THREE.BoxGeometry(ghsW + 0.08, 0.1, 0.1);
        ghRidge.translate(ghsX, ghsY + ghsWallH + ghsPeakH, ghsZ);
        aluGeos.push(ghRidge);

        // =====================================================================
        // 6. BLACK WOODEN WOODSHED [world (25.4, 36) -> local (27.4, 22)] + STONE BORDER + STEPPING STONES + UPLIT APPLE TREE
        // =====================================================================
        const wsX = 27.4; // World x = 25.4 — east edge (27.5) aligns flush with east hedge!
        const wsZ = 22.0; // World z = 36
        const wsW = 4.2;
        const wsD = 2.8;
        const wsH = 2.45;

        const wsBody = new THREE.BoxGeometry(wsW, wsH, wsD);
        wsBody.translate(wsX, wsH * 0.5, wsZ);
        blackWoodGeos.push(wsBody);
        const wsRoof = new THREE.BoxGeometry(wsW + 0.65, 0.18, wsD + 0.75);
        wsRoof.rotateX(0.14);
        wsRoof.translate(wsX, wsH + 0.12, wsZ);
        metalGeos.push(wsRoof);

        // Rustic fieldstone border wall running along the forest path from world (22, 36) to (30, 42) [local (24, 22) -> (32, 28)]
        for (let i = 0; i < 16; i++) {
            const frac = i / 15;
            const sx = THREE.MathUtils.lerp(24.0, 32.0, frac);
            const sz = THREE.MathUtils.lerp(22.0, 28.0, frac) + Math.sin(frac * 3.1) * 0.25;
            const st = new THREE.DodecahedronGeometry(0.46 + (i % 3) * 0.08, 0);
            st.scale(1.18, 0.62, 0.96);
            st.rotateY(i * 0.85);
            st.translate(sx, 0.26, sz);
            stoneGeos.push(st);
        }

        // Large uplit apple tree moved inside garden at world (23.5, 25.5) -> local (25.5, 11.5)
        const apX = 25.5;
        const apZ = 11.5;
        const appleTrunkMat = new THREE.MeshStandardMaterial({ color: 0x4b382a, roughness: 0.94 });
        const appleLeafMat = new THREE.MeshStandardMaterial({
            color: 0x3b5c34,
            emissive: 0x6b4d1a,
            emissiveIntensity: 0.28,
            roughness: 0.85,
            flatShading: true
        });
        const appleFruitMat = new THREE.MeshStandardMaterial({ color: 0xc22b23, roughness: 0.55 });

        const apTrunkGeos: THREE.BufferGeometry[] = [];
        const apMainTrunk = new THREE.CylinderGeometry(0.28, 0.44, 2.7, 7);
        apMainTrunk.translate(apX, 1.35, apZ);
        apTrunkGeos.push(apMainTrunk);
        const apBranchSpecs: Array<[number, number, number, number, number]> = [
            [0.65, 2.75, 0.35, 0.55, -0.55],
            [-0.72, 2.85, 0.25, -0.6, 0.48],
            [0.2, 2.9, -0.7, 0.5, 0.55],
            [-0.3, 2.7, -0.55, -0.45, -0.5]
        ];
        for (let b = 0; b < apBranchSpecs.length; b++) {
            const [bx, by, bz, rx, rz] = apBranchSpecs[b];
            const br = new THREE.CylinderGeometry(0.11, 0.2, 2.2, 6);
            br.rotateX(rx);
            br.rotateZ(rz);
            br.translate(apX + bx, by, apZ + bz);
            apTrunkGeos.push(br);
        }
        const apTrunkMesh = new THREE.Mesh(mergeNormalized(apTrunkGeos), appleTrunkMat);
        apTrunkMesh.castShadow = true;
        apTrunkMesh.receiveShadow = true;
        group.add(apTrunkMesh);

        const apCanopyGeos: THREE.BufferGeometry[] = [];
        const apCanopyBlobs: Array<[number, number, number, number]> = [
            [0, 4.5, 0, 2.25],
            [1.65, 3.85, 0.9, 1.65],
            [-1.7, 3.95, 0.65, 1.7],
            [0.8, 3.9, -1.65, 1.6],
            [-1.1, 3.8, -1.35, 1.55],
            [0.3, 5.15, -0.25, 1.5]
        ];
        for (let c = 0; c < apCanopyBlobs.length; c++) {
            const [cx, cy, cz, r] = apCanopyBlobs[c];
            const blob = new THREE.IcosahedronGeometry(r, 1);
            blob.scale(1.12, 0.82, 1.08);
            blob.translate(apX + cx, cy, apZ + cz);
            apCanopyGeos.push(blob);
        }
        const apCanopyMesh = new THREE.Mesh(mergeNormalized(apCanopyGeos), appleLeafMat);
        apCanopyMesh.castShadow = true;
        apCanopyMesh.receiveShadow = true;
        group.add(apCanopyMesh);

        const appleGeos: THREE.BufferGeometry[] = [];
        for (let a = 0; a < 14; a++) {
            const ang = (a / 14) * Math.PI * 2;
            const rad = 1.6 + (a % 3) * 0.55;
            const ay = 3.25 + (a % 4) * 0.42;
            const ap = new THREE.DodecahedronGeometry(0.14, 0);
            ap.translate(apX + Math.cos(ang) * rad, ay, apZ + Math.sin(ang) * rad);
            appleGeos.push(ap);
        }
        const appleMesh = new THREE.Mesh(mergeNormalized(appleGeos), appleFruitMat);
        group.add(appleMesh);

        // Warm ground uplight spotlighting the apple tree from below
        const apBulb = new THREE.SphereGeometry(0.14, 6, 6);
        apBulb.translate(apX - 0.85, 0.16, apZ + 0.75);
        glowGeos.push(apBulb);
        const apLight = new THREE.PointLight(0xffd27d, 22, 16, 1.45);
        apLight.position.set(apX - 0.6, 1.6, apZ + 0.5);
        group.add(apLight);

        // Blue line: stepping stones starting right at the southernmost altan stairs [local (5.0, 11.8)]
        // running straight diagonally SE to the hedge opening at world (19, 37) [local (21, 23)]!
        const numSteps = 12;
        for (let i = 0; i < numSteps; i++) {
            const t = i / (numSteps - 1);
            const px = THREE.MathUtils.lerp(5.0, 21.0, t);
            const pz = THREE.MathUtils.lerp(11.8, 23.0, t);
            const rad = 0.58 + (i % 3) * 0.04;
            const slab = new THREE.CylinderGeometry(rad, rad * 1.08, 0.09, 7);
            slab.scale(1.12, 1.0, 0.85);
            slab.rotateY(i * 1.1);
            slab.translate(px, 0.045, pz);
            stoneGeos.push(slab);
        }

        // =====================================================================
        // 7. FIGURE-8 STONE-EDGED FLOWER BED IN SOUTH-WEST GARDEN (world (-18, 32) -> local (-16, 18), rotated 180°!)
        // =====================================================================
        const f8X = -16.0; // World x = -18
        const f8Z = 18.0;  // World z = 32
        const soilMat = new THREE.MeshStandardMaterial({ color: 0x3b2c20, roughness: 0.98 });
        const silverLeafMat = new THREE.MeshStandardMaterial({
            color: 0xbec9bf,
            emissive: 0xffe09a,
            emissiveIntensity: 0.42,
            roughness: 0.78,
            flatShading: true
        });
        const flowerOrangeMat = new THREE.MeshStandardMaterial({ color: 0xe66a2c, emissive: 0x3a1808, emissiveIntensity: 0.25, roughness: 0.85 });

        // Rotated 180°: larger lobe at (-1.5, -0.5), smaller lobe at (+1.45, +0.55)
        const lobe1 = new THREE.CylinderGeometry(2.35, 2.4, 0.1, 14); lobe1.translate(f8X - 1.5, 0.05, f8Z - 0.5);
        const lobe2 = new THREE.CylinderGeometry(1.75, 1.8, 0.1, 12); lobe2.translate(f8X + 1.45, 0.05, f8Z + 0.55);
        const soilMesh = new THREE.Mesh(mergeNormalized([lobe1, lobe2]), soilMat);
        soilMesh.receiveShadow = true;
        group.add(soilMesh);

        // Natural fieldstones edging the figure-8 perimeter
        const addEdgeRing = (cx: number, cz: number, rad: number, count: number, skipCx: number, skipCz: number, skipRad: number) => {
            for (let i = 0; i < count; i++) {
                const a = (i / count) * Math.PI * 2;
                const sx = cx + Math.cos(a) * rad;
                const sz = cz + Math.sin(a) * rad;
                if (Math.hypot(sx - skipCx, sz - skipCz) < skipRad) continue;
                const st = new THREE.DodecahedronGeometry(0.24 + (i % 3) * 0.04, 0);
                st.scale(1.15, 0.55, 0.9);
                st.rotateY(a);
                st.translate(sx, 0.13, sz);
                stoneGeos.push(st);
            }
        };
        addEdgeRing(f8X - 1.5, f8Z - 0.5, 2.42, 22, f8X + 1.45, f8Z + 0.55, 1.65);
        addEdgeRing(f8X + 1.45, f8Z + 0.55, 1.82, 16, f8X - 1.5, f8Z - 0.5, 2.25);

        // Silvery ornamental tree in the larger lobe (-1.5, -0.5) + warm golden ground uplight
        const sTrunk = new THREE.CylinderGeometry(0.05, 0.08, 1.55, 6);
        sTrunk.translate(f8X - 1.5, 0.8, f8Z - 0.5);
        timberGeos.push(sTrunk);
        const sLeafGeos: THREE.BufferGeometry[] = [];
        for (let k = 0; k < 5; k++) {
            const ka = (k / 5) * Math.PI * 2;
            const c = new THREE.IcosahedronGeometry(0.55 + (k % 2) * 0.15, 0);
            c.scale(1.1, 0.85, 1.1);
            c.translate(f8X - 1.5 + Math.cos(ka) * 0.42, 1.78 + (k % 2) * 0.28, f8Z - 0.5 + Math.sin(ka) * 0.42);
            sLeafGeos.push(c);
        }
        const sTop = new THREE.IcosahedronGeometry(0.62, 0);
        sTop.translate(f8X - 1.5, 2.2, f8Z - 0.5);
        sLeafGeos.push(sTop);
        const sLeafMesh = new THREE.Mesh(mergeNormalized(sLeafGeos), silverLeafMat);
        sLeafMesh.castShadow = true;
        group.add(sLeafMesh);

        const f8Bulb = new THREE.SphereGeometry(0.11, 6, 6);
        f8Bulb.translate(f8X - 1.75, 0.15, f8Z - 0.7);
        glowGeos.push(f8Bulb);
        const f8Light = new THREE.PointLight(0xffd27d, 10, 9.5, 1.6);
        f8Light.position.set(f8X - 1.6, 1.35, f8Z - 0.6);
        group.add(f8Light);

        // Slender metal trellis obelisk in the smaller lobe (+1.3, +0.55) + orange flower tufts
        const obX = f8X + 1.3;
        const obZ = f8Z + 0.55;
        for (let p = 0; p < 4; p++) {
            const a = (p / 4) * Math.PI * 2;
            const rod = new THREE.CylinderGeometry(0.025, 0.025, 2.1, 4);
            rod.translate(obX + Math.cos(a) * 0.24, 1.08, obZ + Math.sin(a) * 0.24);
            metalGeos.push(rod);
        }
        for (const ry of [0.75, 1.45, 2.05]) {
            const ring = new THREE.TorusGeometry(0.24, 0.022, 4, 8);
            ring.rotateX(Math.PI / 2);
            ring.translate(obX, ry, obZ);
            metalGeos.push(ring);
        }
        const flowerGeos: THREE.BufferGeometry[] = [];
        for (const [fx, fz] of [[2.4, 0.9], [1.9, 1.2], [0.6, 0.9], [-0.4, -1.4], [-2.6, -0.9]]) {
            const fl = new THREE.DodecahedronGeometry(0.22, 0);
            fl.scale(1.1, 0.8, 1.1);
            fl.translate(f8X + fx, 0.26, f8Z + fz);
            flowerGeos.push(fl);
        }
        group.add(new THREE.Mesh(mergeNormalized(flowerGeos), flowerOrangeMat));

        // =====================================================================
        // 8. UPLIT ORNAMENTAL TREE IN NORTH-WEST GARDEN (world (-25, 12) -> local (-23, -2))
        // =====================================================================
        const nwX = -23.0; // World x = -25
        const nwZ = -2.0;  // World z = 12
        const nwTrunk = new THREE.CylinderGeometry(0.14, 0.24, 2.6, 6);
        nwTrunk.translate(nwX, 1.3, nwZ);
        timberGeos.push(nwTrunk);
        const nwCrownGeos: THREE.BufferGeometry[] = [];
        for (let k = 0; k < 5; k++) {
            const ka = (k / 5) * Math.PI * 2;
            const c = new THREE.IcosahedronGeometry(1.15 + (k % 2) * 0.25, 1);
            c.scale(1.1, 0.8, 1.1);
            c.translate(nwX + Math.cos(ka) * 0.85, 3.2 + (k % 2) * 0.45, nwZ + Math.sin(ka) * 0.85);
            nwCrownGeos.push(c);
        }
        const nwCanopyMat = new THREE.MeshStandardMaterial({
            color: 0x5c7a44,
            emissive: 0xffd27d,
            emissiveIntensity: 0.22,
            roughness: 0.82,
            flatShading: true
        });
        const nwCanopy = new THREE.Mesh(mergeNormalized(nwCrownGeos), nwCanopyMat);
        nwCanopy.castShadow = true;
        group.add(nwCanopy);
        const nwBulb = new THREE.SphereGeometry(0.12, 6, 6);
        nwBulb.translate(nwX + 0.55, 0.16, nwZ + 0.4);
        glowGeos.push(nwBulb);
        const nwLight = new THREE.PointLight(0xffd27d, 11, 10.5, 1.6);
        nwLight.position.set(nwX + 0.4, 1.8, nwZ + 0.3);
        group.add(nwLight);

        // Merge all buckets cleanly
        const addBucket = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true, receive = true) => {
            if (geos.length === 0) return;
            const merged = mergeNormalized(geos);
            if (!merged) return;
            const m = new THREE.Mesh(merged, mat);
            m.castShadow = cast;
            m.receiveShadow = receive;
            group.add(m);
            for (let i = 0; i < geos.length; i++) geos[i].dispose();
        };

        addBucket(mexiGeos, mexiMat);
        addBucket(gableGeos, gableWoodMat);
        addBucket(blackWoodGeos, blackWoodMat);
        addBucket(roofGeos, roofMat);
        addBucket(plinthGeos, plinthMat);
        addBucket(timberGeos, timberMat);
        addBucket(trimGeos, common.trimWhite, true, false);
        addBucket(metalGeos, darkMetalMat);
        addBucket(garageDoorGeos, garageDoorMat, false, true);
        addBucket(gravelGeos, gravelMat, false, true);
        addBucket(stoneGeos, stoneMat, true, true);
        addBucket(aluGeos, aluMat);
        addBucket(glassGeos, glassMat, false, false);
        addBucket(litWinGeos, MATERIALS.windowLit, false, false);
        addBucket(darkWinGeos, MATERIALS.windowDark, false, false);
        addBucket(glowGeos, warmGlowMat, false, false);

        group.userData = {
            size: new THREE.Vector3(hW, pH + wH + rH, hD),
            material: MaterialType.CONCRETE,
            colliders: [
                // Main Mexitegel house
                { type: 'box', size: new THREE.Vector3(hW, 7, hD), offset: new THREE.Vector3(0, 0, 0) },
                // Attached north garage
                { type: 'box', size: new THREE.Vector3(gW, 4, gD), offset: new THREE.Vector3(gX, 0, gZ) },
                // Raised front timber deck (-X)
                { type: 'box', size: new THREE.Vector3(dkW, 2, dkD), offset: new THREE.Vector3(dkX, 0, dkZ) },
                // Raised east back patio / altan (+X, stepped L-shape: narrow north + wide south)
                { type: 'box', size: new THREE.Vector3(eaNarrowW, 2.5, eaNarrowD), offset: new THREE.Vector3(eaNarrowX, 0, eaNarrowZ) },
                { type: 'box', size: new THREE.Vector3(eaWideW, 2.5, eaWideD), offset: new THREE.Vector3(eaWideX, 0, eaWideZ) },
                // Raised greenhouse terrace
                { type: 'box', size: new THREE.Vector3(terrW, 3, terrD), offset: new THREE.Vector3(ghX, 0, ghZ) },
                // Black woodshed [world (30, 36)]
                { type: 'box', size: new THREE.Vector3(wsW, 3, wsD), offset: new THREE.Vector3(wsX, 0, wsZ) },
                // Large apple tree trunk [world (30, 26)]
                { type: 'box', size: new THREE.Vector3(1.1, 4, 1.1), offset: new THREE.Vector3(apX, 0, apZ) }
            ]
        };

        return GeneratorUtils.freeze(group);
    }
};
