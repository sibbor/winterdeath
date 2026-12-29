import * as THREE from 'three';
import { TEXTURES } from './AssetLoader';
import { createProceduralDiffuse } from './procedural'
import { patchCutoutMaterial, patchWaterVegetationMaterial } from './materials_water';
import { patchTreeWindMaterial, patchHedgeWindMaterial, patchGrassWindMaterial, patchSunflowerWindMaterial } from './materials_wind';
import { patchWinterSnowMaterial } from './materials_snow';

// --- HELPERS ---
const createSmokeTexture = () => {
    if (typeof document === 'undefined') return new THREE.Texture();
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255,255,255,0.6)');
    grad.addColorStop(0.3, 'rgba(255,255,255,0.3)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
    return new THREE.CanvasTexture(canvas);
};

const setupSmokeMaterial = (mat: THREE.MeshBasicMaterial) => {
    mat.map = createSmokeTexture();
    mat.onBeforeCompile = (shader) => {
        shader.vertexShader = `
            attribute float instanceAlpha;
            varying float vInstanceAlpha;
            ${shader.vertexShader}
        `.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
             vInstanceAlpha = instanceAlpha;`
        );
        shader.fragmentShader = `
            varying float vInstanceAlpha;
            ${shader.fragmentShader}
        `.replace(
            '#include <output_fragment>',
            'gl_FragColor.a *= vInstanceAlpha; #include <output_fragment>'
        );
    };
};

const createBrakeGlowTexture = () => {
    if (typeof document === 'undefined') return new THREE.Texture();
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 512, 512);

    const gradient = ctx.createRadialGradient(256, 256, 0, 256, 256, 250);

    gradient.addColorStop(0, 'rgba(255, 30, 0, 1.0)');   // White/orange/hot core
    gradient.addColorStop(0.2, 'rgba(180, 0, 0, 0.5)');  // Intense red
    gradient.addColorStop(0.5, 'rgba(50, 0, 0, 0.1)');   // Faint red glow
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');        // Exact black/transparent at the edge

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 512, 512);

    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    return tex;
};

// Pre-define common colors
const DIFFUSE = createProceduralDiffuse();

/**
 * AAA Top-Down GPU Dual-Scale Anti-Tiling + Macro Variation Ground Patch.
 * Eliminates visible 10x10m grid repetition from 45m camera height by sampling both
 * diffuse and bump maps in world-space across two non-harmonic scales (rotated 37°),
 * blended with low-frequency 45–110m macro fBm variation (plus subtle snow micro-sparkle).
 * Chains safely with patchCutoutMaterial so water cutouts continue working 1:1!
 */
const patchAntiTileGroundMaterial = <T extends THREE.MeshStandardMaterial>(
    mat: T,
    scaleA: number,
    scaleB: number,
    macroAmp: number,
    isSnow: boolean = false
): T => {
    const prevCompile = mat.onBeforeCompile;
    const prevKeyFn = mat.customProgramCacheKey;

    mat.onBeforeCompile = (shader, renderer) => {
        if (prevCompile) prevCompile(shader, renderer);

        shader.vertexShader = shader.vertexShader
            .replace(
                '#include <common>',
                `varying vec3 vAtWorldPos;\n#include <common>`
            )
            .replace(
                '#include <worldpos_vertex>',
                `#include <worldpos_vertex>
                vec4 atWp = vec4( transformed, 1.0 );
                #ifdef USE_INSTANCING
                    atWp = instanceMatrix * atWp;
                #endif
                vAtWorldPos = ( modelMatrix * atWp ).xyz;`
            );

        shader.fragmentShader = shader.fragmentShader
            .replace(
                '#include <common>',
                `varying vec3 vAtWorldPos;
                float atHash21(vec2 p) {
                    p = fract(p * vec2(127.1, 311.7));
                    p += dot(p, p + 34.23);
                    return fract(p.x * p.y);
                }
                float atNoise(vec2 p) {
                    vec2 i = floor(p);
                    vec2 f = fract(p);
                    f = f * f * (3.0 - 2.0 * f);
                    return mix(
                        mix(atHash21(i), atHash21(i + vec2(1.0, 0.0)), f.x),
                        mix(atHash21(i + vec2(0.0, 1.0)), atHash21(i + vec2(1.0, 1.0)), f.x),
                        f.y
                    );
                }
                float atMacroFbm(vec2 p) {
                    return atNoise(p) * 0.62 + atNoise(p * 2.07 + vec2(9.2, 4.7)) * 0.38;
                }
                vec4 atSampleDual(sampler2D tex, vec2 wp, float blend) {
                    vec2 uvA = wp * ${scaleA.toFixed(5)};
                    vec2 uvB = mat2(0.80, -0.60, 0.60, 0.80) * (wp * ${scaleB.toFixed(5)}) + vec2(3.71, 1.93);
                    return mix(texture2D(tex, uvA), texture2D(tex, uvB), blend);
                }
                #include <common>`
            )
            .replace(
                '#include <map_fragment>',
                `#ifdef USE_MAP
                    float atBlend = smoothstep(0.24, 0.76, atMacroFbm(vAtWorldPos.xz * 0.042));
                    vec4 sampledDiffuseColor = atSampleDual(map, vAtWorldPos.xz, atBlend);
                    float atMacro = atMacroFbm(vAtWorldPos.xz * 0.019 + vec2(13.4, -7.8));
                    ${isSnow
                        ? `// Subtle cold-blue packed hollows vs bright wind-swept snow crests
                           vec3 snowTint = mix(vec3(0.87, 0.92, 1.02), vec3(1.04, 1.05, 1.07), smoothstep(0.25, 0.80, atMacro));
                           sampledDiffuseColor.rgb *= snowTint;
                           // Subtle ice-crystal micro-glint (top-down winter crispness)
                           float glint = step(0.992, atHash21(floor(vAtWorldPos.xz * 4.5)));
                           sampledDiffuseColor.rgb += vec3(0.14, 0.16, 0.20) * glint;`
                        : `sampledDiffuseColor.rgb *= mix(${(1.0 - macroAmp).toFixed(3)}, ${(1.0 + macroAmp).toFixed(3)}, atMacro);`
                    }
                    diffuseColor *= sampledDiffuseColor;
                #endif`
            )
            .replace(
                '#include <bumpmap_pars_fragment>',
                `#ifdef USE_BUMPMAP
                    uniform sampler2D bumpMap;
                    uniform float bumpScale;
                    vec2 dHdxy_fwd() {
                        float atB = smoothstep(0.24, 0.76, atMacroFbm(vAtWorldPos.xz * 0.042));
                        float H = bumpScale * atSampleDual(bumpMap, vAtWorldPos.xz, atB).x;
                        return vec2(dFdx(H), dFdy(H));
                    }
                    vec3 perturbNormalArb( vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection ) {
                        vec3 vSigmaX = dFdx( surf_pos.xyz );
                        vec3 vSigmaY = dFdy( surf_pos.xyz );
                        vec3 vN = surf_norm;
                        vec3 R1 = cross( vSigmaY, vN );
                        vec3 R2 = cross( vN, vSigmaX );
                        float fDet = dot( vSigmaX, R1 ) * faceDirection;
                        vec3 vGrad = sign( fDet ) * ( dHdxy.x * R1 + dHdxy.y * R2 );
                        return normalize( abs( fDet ) * surf_norm - vGrad );
                    }
                #endif`
            );
    };

    const prevKey = prevKeyFn ? prevKeyFn.call(mat) : 'solid';
    mat.customProgramCacheKey = () => `anti_tile_${isSnow ? 'snow' : 'ground'}_${scaleA}_${scaleB}_${prevKey}`;
    mat.needsUpdate = true;
    return mat;
};

// Global cache
let _sharedGlowTexture: THREE.CanvasTexture | null = null;
let _sharedFireTexture: THREE.CanvasTexture | null = null;

export const getSharedFireTexture = (): THREE.CanvasTexture => {
    if (!_sharedFireTexture) {
        if (typeof document === 'undefined') return new THREE.CanvasTexture(undefined as any);
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d')!;

        const gradient = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
        gradient.addColorStop(0.0, 'rgba(255, 252, 220, 1.0)');  // Hot white-yellow core
        gradient.addColorStop(0.22, 'rgba(255, 195, 65, 0.92)'); // Bright golden flame
        gradient.addColorStop(0.52, 'rgba(255, 92, 18, 0.55)');  // Rich fiery orange
        gradient.addColorStop(0.78, 'rgba(180, 28, 5, 0.18)');   // Deep ember crimson
        gradient.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');        // Clean additive fade-out

        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 128, 128);

        _sharedFireTexture = new THREE.CanvasTexture(canvas);
        _sharedFireTexture.generateMipmaps = false;
        _sharedFireTexture.minFilter = THREE.LinearFilter;
        _sharedFireTexture.userData.isSharedAsset = true;
    }
    return _sharedFireTexture;
};

export const createIceMaterial = (): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
        color: 0xbaf2ff,
        emissive: 0x1e88c8,
        emissiveIntensity: 0.55,
        roughness: 0.12,
        metalness: 0.18,
        transparent: true,
        opacity: 0.88,
        flatShading: true
    });

export const getSharedGlowTexture = (): THREE.CanvasTexture => {
    if (!_sharedGlowTexture) {
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext('2d')!;

        // Perfect radial gradient for Additive Blending
        const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
        gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
        gradient.addColorStop(0.3, 'rgba(255, 255, 255, 0.4)');
        gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');

        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 64, 64);

        _sharedGlowTexture = new THREE.CanvasTexture(canvas);

        // Zero-GC Optimization: Disable mipmaps for smooth gradients
        _sharedGlowTexture.generateMipmaps = false;
        _sharedGlowTexture.minFilter = THREE.LinearFilter;
        _sharedGlowTexture.userData.isSharedAsset = true;
    }
    return _sharedGlowTexture;
};

let _sharedShieldAlphaTexture: THREE.CanvasTexture | null = null;
export const getSharedShieldAlphaTexture = (): THREE.CanvasTexture => {
    if (!_sharedShieldAlphaTexture) {
        const w = 128;
        const h = 128;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;

        // Vertical gradient: crisp glowing base fading smoothly to 0% alpha at the top of the tapered shield
        const vGrad = ctx.createLinearGradient(0, h, 0, 0);
        vGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.35)');
        vGrad.addColorStop(0.14, 'rgba(255, 255, 255, 1.0)');
        vGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.72)');
        vGrad.addColorStop(0.84, 'rgba(255, 255, 255, 0.22)');
        vGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
        ctx.fillStyle = vGrad;
        ctx.fillRect(0, 0, w, h);

        // Soft horizontal edge feathering so the arc fades cleanly at left & right edges
        ctx.globalCompositeOperation = 'destination-in';
        const hGrad = ctx.createLinearGradient(0, 0, w, 0);
        hGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.0)');
        hGrad.addColorStop(0.16, 'rgba(255, 255, 255, 1.0)');
        hGrad.addColorStop(0.84, 'rgba(255, 255, 255, 1.0)');
        hGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
        ctx.fillStyle = hGrad;
        ctx.fillRect(0, 0, w, h);

        _sharedShieldAlphaTexture = new THREE.CanvasTexture(canvas);
        _sharedShieldAlphaTexture.generateMipmaps = false;
        _sharedShieldAlphaTexture.minFilter = THREE.LinearFilter;
        _sharedShieldAlphaTexture.userData.isSharedAsset = true;
    }
    return _sharedShieldAlphaTexture;
};

export const MATERIALS = {
    // ---- WEATHER PARTICLES (not patched - the CPU handle these) ----
    particle_snow: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        side: THREE.DoubleSide
    }),
    particle_rain: new THREE.MeshBasicMaterial({
        color: 0xaaaaff,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        side: THREE.DoubleSide
    }),
    particle_ash: new THREE.MeshBasicMaterial({
        color: 0x333333,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        side: THREE.DoubleSide
    }),
    particle_ember: new THREE.MeshBasicMaterial({
        color: 0xff4400,
        transparent: true,
        opacity: 1.0,
        depthWrite: false,
        side: THREE.DoubleSide
    }),

    // ---- ENVIRONMENTAL (VEGETATION & TREES - ALL PATCHED) ----
    grass: patchGrassWindMaterial(new THREE.MeshStandardMaterial({
        color: 0x4a6e4a,
        roughness: 1.0,
        flatShading: true,
        side: THREE.DoubleSide
    })),
    flower: patchGrassWindMaterial(new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.8,
        vertexColors: true,
        side: THREE.DoubleSide
    })),
    wheat: patchGrassWindMaterial(new THREE.MeshStandardMaterial({
        color: 0xd4af37,
        roughness: 1.0,
        flatShading: true,
        side: THREE.DoubleSide
    })),
    grassTuft: patchGrassWindMaterial(new THREE.MeshStandardMaterial({
        color: 0x3a7d3a,
        roughness: 1.0,
        flatShading: true,
        side: THREE.DoubleSide
    })),
    hedge: patchWinterSnowMaterial(patchHedgeWindMaterial(new THREE.MeshStandardMaterial({
        color: 0x3f692b,
        map: DIFFUSE.treeLeaves,
        bumpMap: DIFFUSE.treeLeaves,
        bumpScale: 0.18,
        roughness: 0.85,
        flatShading: true
    })), { threshold: 0.25, softness: 0.30, strength: 0.85, rimFrost: 0.35 }),
    // ---- NATURAL & VEGETATION ----
    waterLily: patchWaterVegetationMaterial(new THREE.MeshStandardMaterial({
        color: 0x4a7c59,
        roughness: 0.8,
        flatShading: true,
        side: THREE.DoubleSide
    })),
    waterLilyFlower: patchWaterVegetationMaterial(new THREE.MeshStandardMaterial({
        color: 0xffeebb,
        roughness: 0.8,
        flatShading: true,
        side: THREE.DoubleSide
    })),
    seaweed: patchWaterVegetationMaterial(new THREE.MeshStandardMaterial({
        color: 0x2e5c3e,
        roughness: 0.9,
        flatShading: true,
        side: THREE.DoubleSide
    })),
    treeSilhouette: patchTreeWindMaterial(new THREE.MeshStandardMaterial({
        color: 0x1e1e1e,
        roughness: 1.0,
        metalness: 0.0,
        flatShading: true,
        side: THREE.DoubleSide
    })),
    treeFirNeedles: patchWinterSnowMaterial(patchTreeWindMaterial(new THREE.MeshStandardMaterial({
        color: 0x3d6629, // Crisp evergreen readable under tactical flashlight + winter hoarfrost
        roughness: 0.78,
        flatShading: true,
        side: THREE.DoubleSide
    })), { threshold: 0.12, softness: 0.35, strength: 0.86, rimFrost: 0.45 }),
    treeLeavesOak: patchWinterSnowMaterial(patchTreeWindMaterial(new THREE.MeshStandardMaterial({
        color: 0x5c853b, // Green for Oak + winter hoarfrost
        roughness: 0.8,
        flatShading: true,
        side: THREE.DoubleSide
    })), { threshold: 0.10, softness: 0.35, strength: 0.88, rimFrost: 0.55 }),
    treeLeavesBirch: patchWinterSnowMaterial(patchTreeWindMaterial(new THREE.MeshStandardMaterial({
        color: 0x9eb53d, // Yellowish-Green for Birch + winter hoarfrost
        roughness: 0.8,
        flatShading: true,
        side: THREE.DoubleSide
    })), { threshold: 0.10, softness: 0.35, strength: 0.88, rimFrost: 0.55 }),
    treeTrunk: patchTreeWindMaterial(new THREE.MeshStandardMaterial({
        color: 0x4a3c31, // Flat dark brown
        roughness: 1.0,
        flatShading: true
    })),
    treeTrunkBirch: patchTreeWindMaterial(new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.9,
        flatShading: true
    })),
    treeTrunkOak: patchTreeWindMaterial(new THREE.MeshStandardMaterial({
        color: 0x5a504a,
        roughness: 1.0,
        bumpMap: TEXTURES.bark_rough_bump,
        bumpScale: 0.1,
        flatShading: true
    })),
    deadWood: new THREE.MeshStandardMaterial({
        color: 0x5c5046,
        roughness: 1.0,
        map: DIFFUSE.bark,
        flatShading: true
    }),

    treeTrunkStatic: new THREE.MeshStandardMaterial({
        color: 0x4a3c31, // Flat dark brown
        roughness: 1.0,
        flatShading: true
    }),

    mountain: (() => {
        // Clone so the repeat settings don't affect MATERIALS.stone
        const mountainMap = DIFFUSE.stone.clone();
        mountainMap.wrapS = mountainMap.wrapT = THREE.RepeatWrapping;
        mountainMap.repeat.set(3, 3); // Large rock face tiling
        mountainMap.needsUpdate = true;
        const mountainBump = TEXTURES.stone_bump.clone();
        mountainBump.wrapS = mountainBump.wrapT = THREE.RepeatWrapping;
        mountainBump.repeat.set(3, 3);
        mountainBump.needsUpdate = true;
        return new THREE.MeshStandardMaterial({
            vertexColors: true,   // Vertex colors tint/modulate the texture
            map: mountainMap,
            bumpMap: mountainBump,
            bumpScale: 0.3,
            flatShading: true,
            roughness: 0.95,
            side: THREE.DoubleSide
        });
    })(),
    stone: new THREE.MeshStandardMaterial({
        color: 0x888888,
        map: DIFFUSE.stone,
        roughness: 0.9,
        bumpMap: TEXTURES.stone_bump,
        bumpScale: 0.2
    }),
    ash: new THREE.MeshStandardMaterial({
        color: 0x222222,
        roughness: 0.9
    }),
    fog: new THREE.MeshBasicMaterial({
        color: 0x111116,
        transparent: true,
        opacity: 0.1,
        depthWrite: false
    }),
    hay: new THREE.MeshStandardMaterial({ color: 0xedc05d, roughness: 1.0, bumpMap: DIFFUSE.gravel, bumpScale: 0.2 }),
    logEnd: new THREE.MeshStandardMaterial({ color: 0xbc8f8f, roughness: 0.8, bumpMap: DIFFUSE.stone, bumpScale: 0.1 }),
    windowLit: new THREE.MeshStandardMaterial({ color: 0xffd98a, emissive: 0xffb347, emissiveIntensity: 2.2 }),
    windowDark: new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.9, metalness: 0.1 }),
    upWindow: new THREE.MeshStandardMaterial({ color: 0xffffaa, emissive: 0xffffaa, emissiveIntensity: 0.5 }),
    caveLampBulb: new THREE.MeshBasicMaterial({ color: 0xffddaa }),
    caveLampCage: new THREE.MeshStandardMaterial({ color: 0x333333, wireframe: true }),
    scarecrowPost: new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.9 }),
    scarecrowHead: new THREE.MeshStandardMaterial({ color: 0xeadbaf, roughness: 1.0 }),
    scarecrowShirt: new THREE.MeshStandardMaterial({ color: 0x6b8e23, roughness: 0.8 }),
    scarecrowHat: new THREE.MeshStandardMaterial({ color: 0x4a3c31, roughness: 1.0 }),

    // ---- WEAPONS & COMBAT ----
    bullet: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    grenade: new THREE.MeshStandardMaterial({ color: 0x3f663f, roughness: 0.6 }),
    molotov: new THREE.MeshStandardMaterial({ color: 0x331100, roughness: 0.3, emissive: 0x331100, emissiveIntensity: 0.2 }),
    flashbang: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, emissive: 0xffffff, emissiveIntensity: 0.2 }),
    flamethrower_flame: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: getSharedFireTexture(),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
    }),
    arc_cannon_bolt: new THREE.LineBasicMaterial({
        color: 0x00ffff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    }),
    arc_cannon_core: new THREE.LineBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    }),

    // ---- VEHICLES ----
    vehicleWindow: new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.1, metalness: 0.9, transparent: true, opacity: 0.7 }),
    vehicleTire: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 }),
    vehicleSirenBase: new THREE.MeshStandardMaterial({ color: 0x111111 }),
    vehicleHeadlight: new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xffffff, emissiveIntensity: 0 }),
    vehicleSirenBlue: new THREE.MeshStandardMaterial({ color: 0x0044ff, emissive: 0x0022ff, emissiveIntensity: 0 }),
    vehicleSirenRed: new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0xaa0000, emissiveIntensity: 0 }),
    vehicleBrakeLight: new THREE.MeshStandardMaterial({ color: 0xaa0000, emissive: 0xff0000, emissiveIntensity: 0 }),
    vehicleAmbulanceYellow: new THREE.MeshStandardMaterial({ color: 0xddff00, roughness: 0.5, metalness: 0.2 }),
    vehicleSign: new THREE.MeshBasicMaterial({ transparent: true }),

    // ---- VEGETATION ----
    sunflowerStem: patchSunflowerWindMaterial(new THREE.MeshStandardMaterial({ color: 0x2f6b28, roughness: 0.88, flatShading: true })),
    sunflowerHead: patchSunflowerWindMaterial(new THREE.MeshStandardMaterial({ color: 0xf4c418, roughness: 0.72, flatShading: true, side: THREE.DoubleSide })),
    sunflowerCenter: patchSunflowerWindMaterial(new THREE.MeshStandardMaterial({ color: 0x2e1a12, roughness: 0.96, flatShading: true })),

    // ---- SPECIAL ----
    textSprite: new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: true }),
    streetLampBulb: new THREE.MeshBasicMaterial({ color: 0xffd088 }),

    // ---- CAMP ----
    camp_flame: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: getSharedFireTexture(),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        userData: { isSharedAsset: true }
    }),
    camp_spark: new THREE.MeshBasicMaterial({ color: 0xffffff, userData: { isSharedAsset: true } }),
    camp_smoke: (() => {
        const m = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 1.0,
            depthWrite: false,
            side: THREE.DoubleSide,
            userData: { isSharedAsset: true }
        });
        setupSmokeMaterial(m);
        return m;
    })(),
    camp_warmWood: new THREE.MeshStandardMaterial({ color: 0x8B4513, roughness: 0.8, userData: { isSharedAsset: true } }),
    camp_darkerWood: new THREE.MeshStandardMaterial({ color: 0x5A3210, roughness: 0.9, userData: { isSharedAsset: true } }),
    camp_metal: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.7, userData: { isSharedAsset: true } }),
    camp_ammoGreen: new THREE.MeshStandardMaterial({ color: 0x335533, roughness: 0.6, userData: { isSharedAsset: true } }),
    camp_medkitRed: new THREE.MeshStandardMaterial({ color: 0xcc0000, userData: { isSharedAsset: true } }),
    camp_ash: new THREE.MeshStandardMaterial({ color: 0x111111, userData: { isSharedAsset: true } }),
    camp_stone: new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.9, userData: { isSharedAsset: true } }),
    camp_log: new THREE.MeshStandardMaterial({ color: 0x5e3723, userData: { isSharedAsset: true } }),
    camp_paper: new THREE.MeshStandardMaterial({ color: 0xffffee, roughness: 0.9, userData: { isSharedAsset: true } }),
    camp_bookCover: new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.8, userData: { isSharedAsset: true } }),
    camp_cross: new THREE.MeshBasicMaterial({ color: 0xffffff, userData: { isSharedAsset: true } }),
    camp_interactable: new THREE.MeshStandardMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false, userData: { isSharedAsset: true } }),

    // Outlines
    camp_outline_gold: new THREE.LineBasicMaterial({ color: 0xffff00, linewidth: 2, userData: { isSharedAsset: true } }),
    camp_outline_green: new THREE.LineBasicMaterial({ color: 0x00ff00, linewidth: 2, userData: { isSharedAsset: true } }),
    camp_outline_red: new THREE.LineBasicMaterial({ color: 0xff0000, linewidth: 2, userData: { isSharedAsset: true } }),
    camp_outline_purple: new THREE.LineBasicMaterial({ color: 0xaa00ff, linewidth: 2, userData: { isSharedAsset: true } }),

    // ---- FAMILY ----
    familyRingFill: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false }),
    familyRingBorder: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }),
    enemyRingFill: new THREE.MeshBasicMaterial({ color: 0xff0000, transparent: true, opacity: 0.15, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    enemyRingBorder: new THREE.MeshBasicMaterial({ color: 0xff0000, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),

    // ---- ZOMBIES ----
    zombie: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }),
    zombieRingMaterial: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.3,
        side: THREE.DoubleSide,
        depthWrite: false
    }),

    // ---- LOOT ----
    scrap: new THREE.MeshStandardMaterial({
        color: 0xffaa00,
        emissive: 0xffaa00,
        emissiveIntensity: 0.8,
        metalness: 0.8,
        roughness: 0.2
    }),

    // Chests (natural wood chest body + bright golden glow ring around it)
    chestStandard: new THREE.MeshStandardMaterial({
        color: 0x7c4f2b,
        map: DIFFUSE.wood,
        emissive: 0x261408,
        emissiveIntensity: 0.25,
        roughness: 0.72,
        metalness: 0.12
    }),
    chestGlow: new THREE.MeshBasicMaterial({
        map: getSharedGlowTexture(),
        color: 0xffd24a,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    }),
    chestBig: new THREE.MeshStandardMaterial({
        color: 0xffd700,
        emissive: 0xffaa00,
        emissiveIntensity: 0.65,
        roughness: 0.35,
        metalness: 0.55
    }),
    chestBigGlow: new THREE.MeshBasicMaterial({
        map: getSharedGlowTexture(),
        color: 0xffaa22,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    }),

    gun: new THREE.MeshStandardMaterial({ color: 0x222222 }),

    aimReticle: new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide, transparent: true, opacity: 0.8 }),
    landingMarker: new THREE.MeshBasicMaterial({ color: 0xff0000, transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
    fire: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: getSharedFireTexture(),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
    }),
    fireZone: new THREE.MeshBasicMaterial({ color: 0xff3300, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }),

    smoke: (() => {
        const m = new THREE.MeshBasicMaterial({
            color: 0xffffff,
            transparent: true,
            opacity: 1.0,
            depthWrite: false,
            side: THREE.DoubleSide
        });
        setupSmokeMaterial(m);
        return m;
    })(),
    sparks: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    }),
    shockwave: new THREE.MeshBasicMaterial({ color: 0xffaa00, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
    blastRadius: new THREE.MeshBasicMaterial({
        color: 0xff0000,
        transparent: true,
        opacity: 0.3,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2
    }),
    flashWhite: new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1.0, blending: THREE.AdditiveBlending, depthWrite: false }),
    glassShard: new THREE.MeshBasicMaterial({ color: 0xccffff, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
    gore: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x420808,
        roughness: 0.32,
        metalness: 0.08,
        flatShading: true
    }), splash: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.8, depthWrite: false, vertexColors: true }),
    bloodSplatter: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false, vertexColors: true }),
    impactSplat: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.9, depthWrite: false, vertexColors: true, side: THREE.DoubleSide }),
    enemy_effect_flame: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        map: getSharedFireTexture(),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
    }),
    enemy_effect_spark: new THREE.MeshBasicMaterial({ color: 0xc7c7c7 }),
    enemy_effect_stun: new THREE.MeshBasicMaterial({ color: 0xc7c7c7 }),
    reflexShield: new THREE.MeshBasicMaterial({
        color: 0x00ffff,
        transparent: true,
        opacity: 0.15,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
    }),
    buff_shield_bubble: new THREE.MeshBasicMaterial({
        color: 0x4488ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false
    }),
    perkShield: new THREE.MeshBasicMaterial({
        color: 0xffff00,
        alphaMap: getSharedShieldAlphaTexture(),
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    }),

    // ---- DECALS ----
    bloodDecal: new THREE.MeshStandardMaterial({
        color: 0xcc2228,
        map: DIFFUSE.bloodPool,
        roughness: 0.28,
        metalness: 0.06,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -4
    }),
    bloodStainDecal: new THREE.MeshStandardMaterial({
        color: 0x881418,
        map: DIFFUSE.bloodPool,
        roughness: 0.42,
        metalness: 0.04,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -2
    }),
    scorchDecal: new THREE.MeshBasicMaterial({
        color: 0x111111,
        transparent: true,
        opacity: 0.7,
        map: DIFFUSE.scorchAlpha,
        side: THREE.DoubleSide,
        depthWrite: false,
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -3
    }),
    footprintDecal: new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.7,
        map: DIFFUSE.footprint,
        side: THREE.DoubleSide,
        depthWrite: false,
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -4
    }),

    // ---- DESIGN & BUILDINGS ----
    building: new THREE.MeshStandardMaterial({
        color: 0x454a50,
        map: DIFFUSE.concrete,
        roughness: 0.84,
        bumpMap: TEXTURES.concrete_bump,
        bumpScale: 0.08
    }),
    concrete: new THREE.MeshStandardMaterial({
        color: 0x70767d,
        map: DIFFUSE.concrete,
        roughness: 0.9,
        bumpMap: TEXTURES.concrete_bump,
        bumpScale: 0.14
    }),
    concreteDoubleSided: new THREE.MeshStandardMaterial({
        color: 0x70767d,
        map: DIFFUSE.concrete,
        roughness: 0.9,
        bumpMap: TEXTURES.concrete_bump,
        bumpScale: 0.14,
        side: THREE.DoubleSide
    }),
    pipe: new THREE.MeshStandardMaterial({ color: 0x8b4513, roughness: 0.6, metalness: 0.4 }),
    mast: new THREE.MeshStandardMaterial({ color: 0x8899aa, roughness: 0.4, metalness: 0.8, wireframe: true }),
    barrel: new THREE.MeshStandardMaterial({ color: 0x404040, roughness: 0.7 }),
    barrelExplosive: new THREE.MeshStandardMaterial({ color: 0xcc2222, roughness: 0.5 }),
    train: new THREE.MeshStandardMaterial({ color: 0xffaa00, roughness: 0.6, metalness: 0.3 }),
    vehicleBody: new THREE.MeshStandardMaterial({
        color: 0x888888,
        roughness: 0.34,
        metalness: 0.42
    }),

    // ---- GROUND (ROADS, PATHS, SNOW — GPU Dual-Scale World-Space Anti-Tiling!) ----
    snow: patchAntiTileGroundMaterial(new THREE.MeshStandardMaterial({
        color: 0xd8e2f0, // Natural cool winter snow (prevents blinding flat blowout)
        map: DIFFUSE.snow,
        roughness: 0.82,
        metalness: 0.04,
        bumpMap: TEXTURES.snow_bump,
        bumpScale: 0.55,
        emissive: 0x0b1220, // Deep night-blue shadow fill for Dead Nation contrast
        emissiveIntensity: 0.14
    }), 1 / 11.0, 1 / 27.0, 0.12, true),
    snowCutout: patchAntiTileGroundMaterial(patchCutoutMaterial(new THREE.MeshStandardMaterial({
        color: 0xd8e2f0,
        map: DIFFUSE.snow,
        roughness: 0.82,
        metalness: 0.04,
        bumpMap: TEXTURES.snow_bump,
        bumpScale: 0.55,
        emissive: 0x0b1220,
        emissiveIntensity: 0.14
    })), 1 / 11.0, 1 / 27.0, 0.12, true),
    asphalt: patchAntiTileGroundMaterial(new THREE.MeshStandardMaterial({
        color: 0x4a505a,
        map: DIFFUSE.asphalt,
        roughness: 0.52,
        metalness: 0.14,
        bumpMap: TEXTURES.asphalt_bump,
        bumpScale: 0.50,
        polygonOffset: true,
        polygonOffsetFactor: -1 // Pull towards camera to prevent Z-fighting with ground
    }), 1 / 9.0, 1 / 23.0, 0.14, false),
    gravel: patchAntiTileGroundMaterial(new THREE.MeshStandardMaterial({
        color: 0x9aa0a6,
        map: DIFFUSE.gravel,
        roughness: 0.96,
        bumpMap: TEXTURES.stone_bump,
        bumpScale: 1.8,
        polygonOffset: true,
        polygonOffsetFactor: -1
    }), 1 / 8.0, 1 / 19.0, 0.14, false),
    gravelCutout: patchAntiTileGroundMaterial(patchCutoutMaterial(new THREE.MeshStandardMaterial({
        color: 0x9aa0a6,
        map: DIFFUSE.gravel,
        roughness: 0.96,
        bumpMap: TEXTURES.stone_bump,
        bumpScale: 1.8,
        polygonOffset: true,
        polygonOffsetFactor: -1
    })), 1 / 8.0, 1 / 19.0, 0.14, false),
    dirt: patchAntiTileGroundMaterial(new THREE.MeshStandardMaterial({
        color: 0x6b5849,
        map: DIFFUSE.dirt,
        roughness: 0.96,
        bumpMap: TEXTURES.stone_bump,
        bumpScale: 1.6,
        polygonOffset: true,
        polygonOffsetFactor: -1
    }), 1 / 8.5, 1 / 21.0, 0.15, false),
    dirtCutout: patchAntiTileGroundMaterial(patchCutoutMaterial(new THREE.MeshStandardMaterial({
        color: 0x6b5849,
        map: DIFFUSE.dirt,
        roughness: 0.96,
        bumpMap: TEXTURES.stone_bump,
        bumpScale: 1.6,
        polygonOffset: true,
        polygonOffsetFactor: -1
    })), 1 / 8.5, 1 / 21.0, 0.15, false),
    sand: patchAntiTileGroundMaterial(new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: DIFFUSE.sand,
        roughness: 1.0,
        bumpMap: (DIFFUSE as any).sand_bump,
        bumpScale: 1.2,
        polygonOffset: true,
        polygonOffsetFactor: -1
    }), 1 / 9.0, 1 / 23.0, 0.12, false),
    sandCutout: patchAntiTileGroundMaterial(patchCutoutMaterial(new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: DIFFUSE.sand,
        roughness: 1.0,
        bumpMap: (DIFFUSE as any).sand_bump,
        bumpScale: 1.2,
        polygonOffset: true,
        polygonOffsetFactor: -1
    })), 1 / 9.0, 1 / 23.0, 0.12, false),
    frost: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1.0,
        alphaMap: DIFFUSE.frostAlpha,
        roughness: 0.2,
        metalness: 0.1,
        bumpMap: TEXTURES.snow_bump,
        bumpScale: 0.1,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1
    }),

    // ---- BUILDING MATERIALS ----
    steel: new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.4, metalness: 0.8 }),
    redWood: new THREE.MeshStandardMaterial({ color: 0x8a2be2, roughness: 0.9 }),
    brick: new THREE.MeshStandardMaterial({
        roughness: 0.95,
        bumpMap: TEXTURES.brick_bump,
        bumpScale: 0.06
    }),
    whiteBrick: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.9,
        bumpMap: TEXTURES.brick_bump,
        bumpScale: 0.05
    }),
    yellowBrick: new THREE.MeshStandardMaterial({
        color: 0xd4c685,
        roughness: 0.95,
        bumpMap: TEXTURES.brick_bump,
        bumpScale: 0.06
    }),
    brownBrick: new THREE.MeshStandardMaterial({
        color: 0x5c4033,
        roughness: 0.95,
        bumpMap: TEXTURES.brick_bump,
        bumpScale: 0.06
    }),
    glass: new THREE.MeshStandardMaterial({ color: 0x88ccff, roughness: 0.1, metalness: 0.9, transparent: true, opacity: 0.6 }),
    glassBroken: new THREE.MeshStandardMaterial({ color: 0x223344, roughness: 0.4, metalness: 0.5 }),
    metalPanel: new THREE.MeshStandardMaterial({ color: 0x778899, roughness: 0.3, metalness: 0.7 }),
    neonSign: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    plaster: new THREE.MeshStandardMaterial({
        color: 0x888888,
        roughness: 0.9,
        bumpMap: TEXTURES.concrete_bump,
        bumpScale: 0.05
    }),
    wood: new THREE.MeshStandardMaterial({
        color: 0x6b5644,
        map: DIFFUSE.wood,
        roughness: 0.88,
        bumpMap: DIFFUSE.containerMetal,
        bumpScale: 0.12
    }),
    redPlanks: new THREE.MeshStandardMaterial({
        color: 0x7c2e2e,
        map: DIFFUSE.planks,
        bumpMap: DIFFUSE.planks_bump,
        bumpScale: 0.15,
        roughness: 0.9
    }),
    wooden_fasade: new THREE.MeshStandardMaterial({
        color: 0x5c4c3e,
        map: DIFFUSE.planks,
        roughness: 0.88,
        bumpMap: DIFFUSE.planks_bump,
        bumpScale: 0.14
    }),
    roofTiles: patchWinterSnowMaterial(new THREE.MeshStandardMaterial({
        color: 0x3a3a3a, // Charcoal grey tiles + snow cap in winter sectors
        bumpMap: DIFFUSE.roof_tiles_bump,
        bumpScale: 0.15,
        roughness: 0.8
    }), { threshold: 0.32, softness: 0.22, strength: 0.94 }),
    sheet_metal: new THREE.MeshStandardMaterial({
        color: 0x666666,
        map: DIFFUSE.containerMetal,
        roughness: 0.4,
        metalness: 0.6
    }),
    blackMetal: new THREE.MeshStandardMaterial({ color: 0x050505, metalness: 0.6, roughness: 0.4 }),
    crossEmissive: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 5.0 }),
    busBlue: new THREE.MeshStandardMaterial({
        color: 0x009ddb,
        roughness: 0.9,
        bumpMap: TEXTURES.concrete_bump,
        bumpScale: 0.1
    }),

    // ---- SPECIAL EVENTS & DISCOVERY ----
    brakeGlow: new THREE.MeshBasicMaterial({
        map: createBrakeGlowTexture(),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.8,
        fog: false,
        userData: { isSharedAsset: true }
    }),
    trajectoryLine: new THREE.MeshBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
        userData: { isSharedAsset: true }
    }),
    busExplosionRing: new THREE.MeshBasicMaterial({
        color: 0xff0000,
        transparent: true,
        opacity: 0.5,
        side: THREE.DoubleSide,
        userData: { isSharedAsset: true }
    }),
    collectibleRing: new THREE.MeshBasicMaterial({
        color: 0x00ffff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.8,
        userData: { isSharedAsset: true }
    }),
    collectibleBeam: new THREE.MeshBasicMaterial({
        color: 0x0088ff,
        transparent: true,
        opacity: 0.1,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        userData: { isSharedAsset: true }
    }),
    collectibleInnerRing: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.6,
        userData: { isSharedAsset: true }
    }),

    // ---- DEBUGGING ----
    debugRed: new THREE.LineBasicMaterial({ color: 0xff0000, userData: { isSharedAsset: true } }),
    debugGreen: new THREE.LineBasicMaterial({ color: 0x00ff00, userData: { isSharedAsset: true } }),
    debugBlue: new THREE.LineBasicMaterial({ color: 0x0000ff, userData: { isSharedAsset: true } }),
    debugYellow: new THREE.LineBasicMaterial({ color: 0xffff00, userData: { isSharedAsset: true } }),
    debugBeam: new THREE.MeshBasicMaterial({
        color: 0x00ffff,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        userData: { isSharedAsset: true }
    }),
    debugTriggerRing: new THREE.MeshBasicMaterial({
        color: 0xffff00,
        transparent: true,
        opacity: 0.3,
        side: THREE.DoubleSide,
        userData: { isSharedAsset: true }
    }),

    container: new THREE.MeshStandardMaterial({
        color: 0x888888,
        map: DIFFUSE.containerMetal,
        roughness: 0.6,
        metalness: 0.5
    }),
    guardrail: new THREE.MeshStandardMaterial({
        color: 0x333333,
        roughness: 0.4,
        metalness: 0.8
    }),
    skidMark: new THREE.MeshBasicMaterial({
        color: 0x050505,
        transparent: true,
        opacity: 0.8,
        side: THREE.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3
    }),
    fenceMesh: new THREE.MeshStandardMaterial({
        map: DIFFUSE.fenceMesh,
        transparent: true,
        alphaTest: 0.4,
        side: THREE.DoubleSide,
        roughness: 0.3,
        metalness: 0.8
    }),
    vehicleBodyRed: new THREE.MeshStandardMaterial({
        color: 0xcc2222,
        roughness: 0.5,
        metalness: 0.3
    }),
    vehicleBodyBlue: new THREE.MeshStandardMaterial({
        color: 0x0055aa,
        roughness: 0.5,
        metalness: 0.3
    }),
    vehicleGlass: new THREE.MeshStandardMaterial({
        color: 0x222222,
        roughness: 0.1,
        metalness: 0.9,
        transparent: true,
        opacity: 0.8
    }),
    treeLeaves: new THREE.MeshStandardMaterial({
        color: 0x224422,
        map: DIFFUSE.treeLeaves,
        transparent: true,
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        roughness: 0.9
    }),
    treeBark: new THREE.MeshStandardMaterial({
        color: 0x443322,
        roughness: 1.0
    })
};

/**
 * Singleton-cache för trädskuggor (Alpha-tested Depth Materials).
 * Förhindrar shader-recompiles vid shadow pass.
 */
export const TREE_DEPTH_MATS: Record<string, THREE.MeshDepthMaterial> = {};

export const getTreeDepthMaterial = (baseMat: THREE.Material): THREE.MeshDepthMaterial => {
    const map = (baseMat as any).map;
    const key = map ? map.uuid : 'no_map';
    if (!TREE_DEPTH_MATS[key]) {
        TREE_DEPTH_MATS[key] = new THREE.MeshDepthMaterial({
            depthPacking: THREE.RGBADepthPacking,
            map: map,
            alphaTest: (baseMat as any).alphaTest || 0.5
        });
    }
    return TREE_DEPTH_MATS[key];
};

/**
 * Färgpalett för rekvisita i Camp (Böcker, Flaskor etc).
 * Förhindrar "new Material()" anrop vid körning.
 */
export const CAMP_PROP_PALETTE = [
    new THREE.MeshStandardMaterial({ color: 0x442211, roughness: 0.8, userData: { isSharedAsset: true } }), // Mörkbrun
    new THREE.MeshStandardMaterial({ color: 0x553322, roughness: 0.8, userData: { isSharedAsset: true } }), // Mellanbrun
    new THREE.MeshStandardMaterial({ color: 0x221100, roughness: 0.9, userData: { isSharedAsset: true } }), // Svartbrun
    new THREE.MeshStandardMaterial({ color: 0x555555, roughness: 0.7, userData: { isSharedAsset: true } }), // Grå
    new THREE.MeshStandardMaterial({ color: 0x334433, roughness: 0.6, userData: { isSharedAsset: true } }), // Flaskgrön
    new THREE.MeshStandardMaterial({ color: 0x662222, roughness: 0.8, transparent: true, opacity: 0.8, userData: { isSharedAsset: true } }), // Vinröd/Glas
];
