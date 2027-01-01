import * as THREE from 'three';
import { TEXTURES } from './AssetLoader';
import { WATER_SYSTEM } from '../../content/constants';
import { WaterShape } from '../../types/WaterTypes';

// Safe fallback texture to satisfy WebGL samplers before the image loads
const dummyNoise = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, THREE.RGBAFormat);
dummyNoise.colorSpace = THREE.SRGBColorSpace;
dummyNoise.needsUpdate = true;

// ============================================================================
// WATER GEOMETRY POOL (Eliminates main-thread blocking during sector load)
// ============================================================================
const _geometryCache = new Map<string, THREE.PlaneGeometry>();

export const WaterGeometryPool = {
    getGeometry(width: number, depth: number, shape: WaterShape): THREE.PlaneGeometry {
        const key = `${shape}_${width}_${depth}`;
        let geo = _geometryCache.get(key);
        if (!geo) {
            const res = Math.min(64, Math.max(24, Math.floor(Math.max(width, depth) * 0.55)));
            const w = shape === WaterShape.CIRCLE ? Math.max(width, depth) : width;
            const d = shape === WaterShape.CIRCLE ? Math.max(width, depth) : depth;
            geo = new THREE.PlaneGeometry(w, d, res, res);
            geo.rotateX(-Math.PI / 2);
            geo.userData.isSharedAsset = true;
            _geometryCache.set(key, geo);
        }
        return geo;
    },

    clear(): void {
        for (const geo of _geometryCache.values()) {
            geo.dispose();
        }
        _geometryCache.clear();
    }
};

// ============================================================================
// SHARED VEGETATION UNIFORMS (Bypasses per-material allocations)
// ============================================================================
export const SHARED_WATER_VEG_UNIFORMS = {
    uTime: { value: 0.0 },
    uWaterDirection: { value: new THREE.Vector2(1.0, 0.0) },
    uWaveStrength: { value: 1.0 }
};

// Pre-allocated static colors to prevent GC thrashing inside shader uniforms
const WATER_BASE_COLOR = new THREE.Color(0x10479a);
const WATER_SHALLOW_COLOR = new THREE.Color(0xaaccff);
const WATER_FOAM_COLOR = new THREE.Color(0xffffff);

// ============================================================================
// WATER UNIFORMS INTERFACE (Typed for V8 hidden-class monomorphization)
// ============================================================================
export interface WaterUniforms {
    uTime: { value: number };
    uWaveStrength: { value: number };
    uBaseColor: { value: THREE.Color };
    uShallowColor: { value: THREE.Color };
    uFoamColor: { value: THREE.Color };
    uPlaneSize: { value: THREE.Vector2 };
    uIsCircle: { value: number };
    uWaterDepth: { value: number };
    uRipples: { value: THREE.Vector4[] };
    uObjectPositions: { value: THREE.Vector4[] };
    uBoatHulls: { value: THREE.Vector4[] };
    uBoatHullSizes: { value: THREE.Vector4[] };
    uWakes: { value: THREE.Vector4[] };
    uWakeParams: { value: THREE.Vector4[] };
    uLightPosition: { value: THREE.Vector3 };
    uSkyLightColor: { value: THREE.Color };
    uSkyLightIntensity: { value: number };
    uWaterDirection: { value: THREE.Vector2 };
    uNoiseTexture: { value: THREE.Texture };
    uFlashlightPos: { value: THREE.Vector4 };
    uFlashlightDir: { value: THREE.Vector4 };
    uRainIntensity: { value: number };
    [key: string]: THREE.IUniform;
}

// Pre-allocated Vector templates for per-surface uniforms — written once per WaterSurface init
// Each surface still gets its own Vector2/Vector3 (values differ per body), but we use a
// clean constructor pattern instead of anonymous inline object literals.
const _mkV2 = (x: number, y: number) => new THREE.Vector2(x, y);
const _mkV3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// Module-level template: 8 inactive cutout markers (w < 0 = disabled in GLSL)
const _cutoutBodiesTemplate: THREE.Vector4[] = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, -1));

const _mkCutoutBodies = (): THREE.Vector4[] =>
    Array.from({ length: 8 }, (_, i) => _cutoutBodiesTemplate[i].clone());

/**
 * Modifies a standard material to physically cut out holes (discard pixels)
 * where water bodies exist, preventing Z-fighting and allowing water depth.
 */
export function patchCutoutMaterial<T extends THREE.Material>(mat: T): T {
    // Allocate 8 Vector4s from the module-level template — cleaner than Array.fill().map()
    mat.userData.uWaterBodies = { value: _mkCutoutBodies() };

    mat.onBeforeCompile = (shader) => {
        // No defensive re-allocation — userData is always set above before compilation
        shader.uniforms.uWaterBodies = mat.userData.uWaterBodies;

        shader.vertexShader = shader.vertexShader.replace(
            '#include <common>',
            `varying vec3 vWorldPos_Cutout;\n#include <common>`
        ).replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>
            vec4 cutoutWorldPosition = vec4( transformed, 1.0 );
            #ifdef USE_INSTANCING
                cutoutWorldPosition = instanceMatrix * cutoutWorldPosition;
            #endif
            vWorldPos_Cutout = (modelMatrix * cutoutWorldPosition).xyz;`
        );

        shader.fragmentShader = shader.fragmentShader.replace(
            '#include <common>',
            `uniform vec4 uWaterBodies[8];\nvarying vec3 vWorldPos_Cutout;\n#include <common>`
        ).replace(
            '#include <clipping_planes_fragment>',
            `#include <clipping_planes_fragment>
            for(int i = 0; i < 8; i++) {
                vec4 water = uWaterBodies[i];
                if (water.w < -0.5) continue; // Inactive water body
                
                float dist = length(vWorldPos_Cutout.xz - water.xy);
                if (water.w > 0.5) { // Circular cutout
                    if (dist < water.z) discard;
                } else { // Rectangular cutout (z is half-width/depth)
                    if (abs(vWorldPos_Cutout.x - water.x) < water.z && abs(vWorldPos_Cutout.z - water.y) < water.z) discard;
                }
            }`
        );
    };

    mat.customProgramCacheKey = () => 'ground_cutout_material_' + mat.uuid;
    mat.needsUpdate = true;
    return mat;
}

// ============================================================================
// WATER SHADER DEFINITIONS
// ============================================================================
const vertexShader = `
    uniform float uTime;
    uniform float uWaveStrength;
    uniform vec2 uWaterDirection;
    uniform vec4 uRipples[${WATER_SYSTEM.MAX_RIPPLES}];
    uniform vec4 uBoatHulls[4];
    uniform vec4 uBoatHullSizes[4];
    uniform vec4 uWakes[6];
    uniform vec4 uWakeParams[6];
    uniform sampler2D uNoiseTexture; 
    uniform vec2 uPlaneSize;
    uniform float uIsCircle;
    
    varying vec3 vNormal;
    varying vec3 vViewPosition;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;
    varying float vWaveHeight;
    varying vec2 vUV;

    void main() {
        vLocalPos = position;
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        
        float waveScale = 0.45;
        // Multi-directional Gerstner + wind-synced cross-swell superposition (AquaLibra-inspired fluid surface)
        vec2 windDir = length(uWaterDirection) > 0.001 ? normalize(uWaterDirection) : vec2(1.0, 0.0);
        vec2 crossDir1 = normalize(vec2(windDir.x * 0.82 - windDir.y * 0.57, windDir.x * 0.57 + windDir.y * 0.82));
        vec2 crossDir2 = normalize(vec2(windDir.x * 0.78 + windDir.y * 0.62, -windDir.x * 0.62 + windDir.y * 0.78));
        float speedFactor = 0.6 + uWaveStrength * 0.45;

        float ph1 = dot(worldPosition.xz, windDir) * 0.48 - uTime * 1.45 * speedFactor;
        float ph2 = dot(worldPosition.xz, crossDir1) * 0.72 - uTime * 1.15 * speedFactor;
        float ph3 = dot(worldPosition.xz, crossDir2) * 1.12 - uTime * 1.85 * speedFactor;
        float ph4 = dot(worldPosition.xz, vec2(-windDir.y, windDir.x)) * 0.34 - uTime * 0.75 * speedFactor;

        // Edge dampening to keep shores calm
        float edgeDist = 0.0;
        if (uIsCircle > 0.5) {
            edgeDist = (uPlaneSize.x * 0.5) - length(position.xz);
        } else {
            edgeDist = min((uPlaneSize.x * 0.5) - abs(position.x), (uPlaneSize.y * 0.5) - abs(position.z));
        }
        float edgeDampen = smoothstep(0.0, 2.2, max(0.0, edgeDist));

        // Gerstner-style vertical elevation + subtle horizontal chop
        float swell = (sin(ph1) * 0.34 + sin(ph2) * 0.22 + sin(ph3) * 0.11 + sin(ph4) * 0.14);
        float baseWave = (swell * 0.5 + 0.22) * uWaveStrength * edgeDampen;
        worldPosition.x += (cos(ph1) * windDir.x * 0.10 + cos(ph2) * crossDir1.x * 0.06) * uWaveStrength * edgeDampen;
        worldPosition.z += (cos(ph1) * windDir.y * 0.10 + cos(ph2) * crossDir1.y * 0.06) * uWaveStrength * edgeDampen;

        float noiseDetail = texture2D(uNoiseTexture, worldPosition.xz * 0.09 + windDir * (uTime * 0.04)).r;

        // Process dynamic ripples (damped multi-ring Bessel-like wakes) and explosive geyser columns
        float rippleSum = 0.0;
        float columnSum = 0.0;
        for(int i = 0; i < ${WATER_SYSTEM.MAX_RIPPLES}; i++) {
            vec4 rip = uRipples[i];
            if (rip.z < -100.0) continue;

            float d = distance(worldPosition.xz, rip.xy);
            float age = (uTime * 1000.0) - rip.z;

            // 1. Water Column / Splash Geyser (ONLY true explosions & heavy vehicle plunges — never swimming!)
            if (rip.w > 2.2 && age > 0.0 && age < 1200.0) {
                float progress = age / 1200.0;
                float colHeight = sin(progress * 3.14159) * min(2.6, (rip.w - 1.6) * 1.15);
                float colRadius = 0.65 + (1.0 - progress) * min(2.4, rip.w * 0.55);

                if (d < colRadius) {
                    float radialFactor = 1.0 - (d / colRadius);
                    float colNoise = texture2D(uNoiseTexture, worldPosition.xz * 0.15 + vec2(0.0, uTime * 2.0)).r;
                    columnSum += colHeight * radialFactor * radialFactor * (0.65 + colNoise * 0.55);
                }
            }

            // 2. AquaLibra-style Ricker zero-mean expanding ripple ring (hump + trough)
            if (age > 0.0 && age < 3400.0) {
                float radius = (age / 1000.0) * 4.2;
                float deltaR = (d - radius) * 1.15;
                if (abs(deltaR) < 2.4) {
                    float decay = pow(max(0.0, 1.0 - (age / 3400.0)), 1.25);
                    float r2 = deltaR * deltaR;
                    float ricker = (1.0 - 1.6 * r2) * exp(-r2 * 0.95);
                    float safeStrength = clamp(rip.w, 0.0, 1.8);
                    rippleSum += ricker * safeStrength * decay;
                }
            }
        }

        // 3. Conical V-shaped Kelvin wakes behind boats and swimming players/family members
        float wakeWaveSum = 0.0;
        for (int i = 0; i < 6; i++) {
            vec4 wp = uWakeParams[i];
            if (wp.x < 0.02) continue;
            vec4 w = uWakes[i];
            vec2 fwd = w.zw;
            vec2 perp = vec2(-fwd.y, fwd.x);
            vec2 rel = worldPosition.xz - w.xy;
            float behind = -dot(rel, fwd);
            if (behind > 0.0 && behind < wp.y) {
                float lateral = abs(dot(rel, perp));
                float t = behind / wp.y;
                float coneHalfW = wp.z * 0.45 + behind * 0.40;
                float armDist = abs(lateral - coneHalfW);
                float armThick = 0.38 + behind * 0.14;
                float arm = exp(-(armDist * armDist) / (armThick * armThick));
                float fade = smoothstep(0.0, 0.14, t) * (1.0 - t) * (1.0 - t * 0.4);
                float waveOsc = 0.65 + 0.35 * sin(behind * 2.6 - uTime * 7.2);
                float amp = (wp.w > 0.5 ? 0.24 : 0.12) * wp.x;
                wakeWaveSum += arm * fade * waveOsc * amp;
            }
        }

        // Suppress water mesh displacement inside boat hulls so waves never poke through the floor
        float hullSuppress = 1.0;
        for (int i = 0; i < 4; i++) {
            vec4 hs = uBoatHullSizes[i];
            if (hs.z < 0.5) continue;
            vec4 hb = uBoatHulls[i];
            vec2 rel = worldPosition.xz - hb.xy;
            float lz = rel.x * hb.w + rel.y * hb.z;
            float lx = rel.x * hb.z - rel.y * hb.w;
            if (abs(lz) < hs.y + 0.4 && abs(lx) < hs.x + 0.4) {
                hullSuppress = 0.0;
            }
        }

        vWaveHeight = (baseWave + clamp(rippleSum * 0.34, -0.55, 0.55) + min(columnSum, 2.8) + min(wakeWaveSum, 0.36) + (noiseDetail * 0.06) * edgeDampen) * hullSuppress;
        worldPosition.y += vWaveHeight;

        vWorldPos = worldPosition.xyz;
        vUV = uv;

        vec4 mvPosition = viewMatrix * worldPosition;
        vViewPosition = -mvPosition.xyz;
        vNormal = normalMatrix * normal;
        gl_Position = projectionMatrix * mvPosition;
    }
`;

const fragmentShader = `
    uniform float uTime;
    uniform float uWaveStrength;
    uniform vec2 uWaterDirection;
    uniform vec3 uBaseColor;
    uniform vec3 uShallowColor;
    uniform vec3 uFoamColor;
    uniform vec3 uLightPosition;
    uniform vec3 uSkyLightColor;
    uniform float uSkyLightIntensity;
    uniform vec4 uObjectPositions[${WATER_SYSTEM.MAX_FLOATING_OBJECTS}];
    uniform vec4 uBoatHulls[4];
    uniform vec4 uBoatHullSizes[4];
    uniform vec4 uWakes[6];
    uniform vec4 uWakeParams[6];
    uniform vec2 uPlaneSize;
    uniform float uIsCircle;
    uniform float uWaterDepth;
    uniform sampler2D uNoiseTexture;
    uniform vec4 uFlashlightPos; // xyz = pos, w = range
    uniform vec4 uFlashlightDir; // xyz = dir, w = intensity (0 = off)
    uniform float uRainIntensity;

    varying vec2 vUV;
    varying vec3 vViewPosition;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;
    varying float vWaveHeight;

    // Pre-baked hardware-filtered noise lookup (replaces 10 procedural vnoise / 40 hash21 calls per pixel!)
    vec2 sampleRipple(vec2 p) {
        return texture2D(uNoiseTexture, p * 0.14).rg;
    }

    void main() {
        float distToEdge;
        if (uIsCircle > 0.5) {
            float radialDist = length(vLocalPos.xz);
            if (radialDist > uPlaneSize.x * 0.5) discard;
            distToEdge = uPlaneSize.x * 0.5 - radialDist;
        } else {
            distToEdge = min(uPlaneSize.x * 0.5 - abs(vLocalPos.x), uPlaneSize.y * 0.5 - abs(vLocalPos.z));
        }

        float depthFactor = smoothstep(0.0, uWaterDepth, distToEdge);

        // --- BOAT HULL CUTOUT (Water & waves NEVER clip through the wooden boat floor!) ---
        float boatHullRimFoam = 0.0;
        for (int i = 0; i < 4; i++) {
            vec4 hs = uBoatHullSizes[i];
            if (hs.z < 0.5) continue;
            vec4 hb = uBoatHulls[i];
            vec2 rel = vWorldPos.xz - hb.xy;
            // Local boat frame: +lz = bow (front), +lx = starboard
            float lz = rel.x * hb.w + rel.y * hb.z;
            float lx = rel.x * hb.z - rel.y * hb.w;
            float u = (lz + hs.y) / (2.0 * hs.y); // 0 = stern, 1 = bow
            if (u > -0.08 && u < 1.08) {
                // Tapered rowboat hull width profile: flat stern (0.68), widest midship (1.0), sharp bow (0.04)
                float uc = clamp(u, 0.0, 1.0);
                float bowTaper = uc < 0.52 ? mix(0.68, 1.0, smoothstep(0.0, 0.52, uc)) : mix(1.0, 0.04, pow((uc - 0.52) / 0.48, 1.35));
                float localHalfW = hs.x * bowTaper;
                float sideDist = abs(lx) - localHalfW;
                float endDist = max(-lz - hs.y, lz - hs.y);
                float hullSdf = max(sideDist, endDist);
                if (hullSdf < -0.06) discard;
                boatHullRimFoam += (1.0 - smoothstep(-0.06, 0.42, hullSdf)) * 0.65;
            }
        }

        // Geometric surface normal from world derivatives (driven by WindSystem Gerstner waves)
        vec3 fdx = dFdx(vWorldPos);
        vec3 fdy = dFdy(vWorldPos);
        vec3 geoN = normalize(cross(fdx, fdy));

        // Two-Phase Wind-Aligned Flow Map: continuous fine wind ripples without UV stretching or rings
        vec2 windDir = length(uWaterDirection) > 0.001 ? normalize(uWaterDirection) : vec2(1.0, 0.0);
        vec2 perpDir = vec2(-windDir.y, windDir.x);
        vec2 flowVel = windDir * (0.45 + uWaveStrength * 0.55);

        // Anisotropic coordinates stretched gently across wind direction for authentic wind-blown chop
        vec2 anisoUV = vec2(dot(vWorldPos.xz, windDir) * 1.35, dot(vWorldPos.xz, perpDir) * 0.68);
        float ph1 = fract(uTime * 0.42);
        float ph2 = fract(uTime * 0.42 + 0.5);
        float bw = abs(2.0 * ph1 - 1.0);

        float speedFlow = 0.75 + uWaveStrength * 0.65;
        vec2 s1 = sampleRipple(anisoUV - vec2(ph1 * speedFlow * 2.2, 0.0));
        vec2 s2 = sampleRipple(anisoUV - vec2(ph2 * speedFlow * 2.2, 0.0) + vec2(17.3, 9.1));
        vec2 flPair = mix(s1, s2, bw);
        float fl = flPair.x;
        float flb = flPair.y;

        // Wind-perturbed surface normal
        vec3 normal = normalize(geoN + vec3((fl - 0.5) * 0.24, 0.0, (flb - 0.5) * 0.24));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 lightDir = normalize(uLightPosition);
        vec3 halfDir = normalize(lightDir + viewDir);

        // Dual Specular + Fresnel + Wave-Slope Relief (crisp cold Nordic lake reflections)
        float specBroad = pow(max(dot(normal, halfDir), 0.0), 22.0);
        float specSharp = pow(max(dot(normal, halfDir), 0.0), 84.0);
        float fres = pow(1.0 - max(dot(normal, viewDir), 0.0), 3.4);
        float waveRelief = dot(normal.xz, normalize(lightDir.xz + vec2(1e-5)));

        // Beer-Lambert depth absorption scaled by day/night sky lighting (dark arctic lake at night, vivid in daylight)
        float skyAmb = clamp(uSkyLightIntensity, 0.0, 1.4);
        float lightScale = mix(0.18, 1.05, smoothstep(0.0, 1.0, skyAmb));
        vec3 deepColor = uBaseColor * 0.46;
        vec3 waterColor = mix(uShallowColor * 0.85, deepColor, pow(depthFactor, 0.68));
        waterColor *= (0.90 + fl * 0.20) * lightScale;

        // Slope relief + Fresnel sky reflection + moonlight/sunlight crest glints
        vec3 skyRefl = mix(vec3(0.22, 0.38, 0.58), uSkyLightColor, 0.68) * max(0.11, skyAmb * 0.92);
        waterColor += vec3(0.10, 0.20, 0.32) * clamp(waveRelief * 1.15, -0.14, 0.34) * max(0.12, skyAmb);
        waterColor = mix(waterColor, skyRefl, clamp(fres * (0.44 + length(normal.xz) * 1.05), 0.0, 0.72));
        waterColor += (uSkyLightColor * 0.65 + vec3(0.35)) * (specBroad * 0.24 + specSharp * 0.92) * max(0.14, skyAmb);

        // Dynamic Player Flashlight specular shimmer & cold underwater scatter
        float flEnergyTotal = 0.0;
        if (uFlashlightDir.w > 0.01) {
            vec3 Lvec = uFlashlightPos.xyz - vWorldPos;
            float lDist = length(Lvec);
            vec3 L = Lvec / max(0.001, lDist);
            float dirH = dot(normalize(vec3(-L.x, 0.0, -L.z) + vec3(0.0, 0.0, 1e-5)), normalize(vec3(uFlashlightDir.x, 0.0, uFlashlightDir.z) + vec3(0.0, 0.0, 1e-5)));
            float cone = smoothstep(0.55, 0.92, dirH);
            float atten = (1.0 / (1.0 + 0.04 * lDist + 0.008 * lDist * lDist)) * (1.0 - smoothstep(2.0, uFlashlightPos.w, lDist));
            vec3 Hfl = normalize(L + viewDir);
            float flSpec = pow(max(dot(normal, Hfl), 0.0), 36.0) * 1.15;
            float flEnergy = cone * atten * uFlashlightDir.w;
            flEnergyTotal = flEnergy;
            waterColor += vec3(0.58, 0.86, 1.0) * flEnergy * (0.18 + fl * 0.14 + flSpec * 0.95);
        }

        // --- AquaLibra Steepness Crest Foam + Floating Object Wake + Dual-Octave Shore Foam ---
        float steep = length(geoN.xz);
        float crestFoam = smoothstep(0.16, 0.40, steep) * (0.45 + 0.55 * fl);

        float objProximity = 0.0;
        for(int i = 0; i < ${WATER_SYSTEM.MAX_FLOATING_OBJECTS}; i++) {
            vec4 op = uObjectPositions[i];
            if (op.w > 0.0) {
                float dist = distance(vWorldPos.xz, op.xy);
                float prox = 1.0 - smoothstep(op.z * 0.2, op.z * 1.55, dist);
                objProximity += prox * op.w;
            }
        }
        vec2 foamTap = texture2D(uNoiseTexture, vWorldPos.xz * 0.34 - vec2(uTime * 0.025, -uTime * 0.018) + vec2(fl * 0.08, flb * 0.08)).rg;
        float foamNoise = foamTap.x * 0.68 + foamTap.y * 0.32;

        // --- Conical V-shaped Kelvin wake foam behind boats and swimming players/family ---
        float wakeFoamSum = 0.0;
        for (int i = 0; i < 6; i++) {
            vec4 wp = uWakeParams[i];
            if (wp.x < 0.02) continue;
            vec4 w = uWakes[i];
            vec2 fwd = w.zw;
            vec2 perp = vec2(-fwd.y, fwd.x);
            vec2 rel = vWorldPos.xz - w.xy;
            float behind = -dot(rel, fwd);
            if (behind > 0.0 && behind < wp.y) {
                float lateral = abs(dot(rel, perp));
                float t = behind / wp.y;
                float coneHalfW = wp.z * 0.45 + behind * 0.40;
                float armDist = abs(lateral - coneHalfW);
                float armThick = (wp.w > 0.5 ? 0.36 : 0.24) + behind * 0.12;
                float vArms = exp(-(armDist * armDist) / (armThick * armThick));
                // Subtle frothy prop/kick trail right down the center behind the stern/feet
                float centerTrail = exp(-(lateral * lateral) / (wp.z * wp.z * 0.35 + 0.08)) * (1.0 - smoothstep(0.0, 0.55, t)) * 0.55;
                float rippleStripes = 0.72 + 0.28 * sin(behind * 3.8 - uTime * 8.5);
                float fade = smoothstep(0.0, 0.08, t) * (1.0 - t);
                wakeFoamSum += (vArms * rippleStripes + centerTrail) * fade * wp.x;
            }
        }

        float objFoam = smoothstep(0.26, 0.72, objProximity * (0.45 + 0.65 * foamNoise));
        float wakeFoam = smoothstep(0.14, 0.62, (wakeFoamSum + boatHullRimFoam) * (0.55 + 0.60 * foamNoise));
        float breathe = sin(uTime * 0.85) * 0.22;
        float shoreBand = 1.0 - smoothstep(0.0, 1.7 + breathe, distToEdge);
        float shoreFoam = shoreBand * smoothstep(0.28, 0.78, foamNoise) * 0.85;

        // --- Procedural Raindrop Impact Ripples on Water Surface (Zero-GC GPU, active when WeatherType.RAIN) ---
        float rainRipples = 0.0;
        if (uRainIntensity > 0.01) {
            for (int layer = 0; layer < 2; layer++) {
                float scale = layer == 0 ? 0.85 : 1.35;
                float speed = layer == 0 ? 1.55 : 1.95;
                vec2 gp = vWorldPos.xz * scale + vec2(float(layer) * 17.3, float(layer) * 9.1);
                vec2 cell = floor(gp);
                vec2 f = fract(gp);
                float h1 = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
                float h2 = fract(sin(dot(cell, vec2(269.5, 183.3))) * 43758.5453);
                float h3 = fract(sin(dot(cell, vec2(419.2, 371.9))) * 43758.5453);
                // Only ~65% of cells active per cycle for natural scattered raindrop cadence
                if (h3 > 0.35) {
                    float age = fract(uTime * speed + h1);
                    vec2 dropPos = vec2(0.2 + h1 * 0.6, 0.2 + h2 * 0.6);
                    float d = length(f - dropPos);
                    float radius = age * 0.44;
                    float ring = exp(-pow((d - radius) * 26.0, 2.0));
                    float innerRing = exp(-pow((d - radius * 0.58) * 32.0, 2.0)) * 0.55;
                    float fade = smoothstep(0.0, 0.08, age) * pow(1.0 - age, 1.45);
                    rainRipples += (ring + innerRing) * fade;
                }
            }
            rainRipples = clamp(rainRipples * uRainIntensity, 0.0, 1.0);
        }

        float finalFoam = clamp(shoreFoam * 0.62 + objFoam + wakeFoam + crestFoam * 0.65 + rainRipples * 0.55, 0.0, 1.0);
        // Night-aware lit foam so shoreline foam never glows neon-white at midnight
        vec3 litFoamColor = uFoamColor * (uSkyLightColor * max(0.12, skyAmb * 0.90) + vec3(0.03, 0.05, 0.08) + vec3(flEnergyTotal * 0.85));
        vec3 finalColor = mix(waterColor, litFoamColor, finalFoam * 0.85);

        float defaultOpacity = clamp(0.32 + 0.26 * depthFactor + fres * 0.14 + finalFoam * 0.28, 0.26, 0.74);
        gl_FragColor = vec4(finalColor, defaultOpacity);
    }
`;

/**
 * Creates an advanced, interactive water shader material.
 * Highly optimized: Removed unused styles, clamped physics, and reduced texture lookups.
 */
export function createWaterMaterial(
    width: number,
    depth: number,
    ripples: THREE.Vector4[],
    objectPositions: THREE.Vector4[],
    shape: WaterShape = WaterShape.RECT,
    boatHulls?: THREE.Vector4[],
    boatHullSizes?: THREE.Vector4[],
    wakes?: THREE.Vector4[],
    wakeParams?: THREE.Vector4[]
): THREE.ShaderMaterial {
    const mat = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide
    });

    const fallbackHulls = boatHulls || Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 1, 0));
    const fallbackHullSizes = boatHullSizes || Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 0));
    const fallbackWakes = wakes || Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, 0, 1));
    const fallbackWakeParams = wakeParams || Array.from({ length: 6 }, () => new THREE.Vector4(0, 0, 0, 0));

    // Assign typed uniform layout directly to bypass UniformsUtils.clone() overhead
    const uniforms: WaterUniforms = {
        uTime: { value: 0.0 },
        uWaveStrength: { value: 1.0 },
        uBaseColor: { value: WATER_BASE_COLOR },
        uShallowColor: { value: WATER_SHALLOW_COLOR },
        uFoamColor: { value: WATER_FOAM_COLOR },
        uPlaneSize: { value: _mkV2(width, depth) },
        uIsCircle: { value: shape === WaterShape.CIRCLE ? 1.0 : 0.0 },
        uWaterDepth: { value: 2.0 },
        uRipples: { value: ripples },
        uObjectPositions: { value: objectPositions },
        uBoatHulls: { value: fallbackHulls },
        uBoatHullSizes: { value: fallbackHullSizes },
        uWakes: { value: fallbackWakes },
        uWakeParams: { value: fallbackWakeParams },
        uLightPosition: { value: _mkV3(10, 20, 10) },
        uSkyLightColor: { value: new THREE.Color(0xffffff) },
        uSkyLightIntensity: { value: 1.0 },
        uWaterDirection: { value: _mkV2(1, 0) },
        uNoiseTexture: { value: TEXTURES.water_ripple || dummyNoise },
        uFlashlightPos: { value: new THREE.Vector4(0, 2, 0, 26) },
        uFlashlightDir: { value: new THREE.Vector4(0, 0, 1, 0) },
        uRainIntensity: { value: 0.0 }
    };
    mat.uniforms = uniforms;

    return mat;
}

/**
 * Patches vegetation materials (like reeds or water lilies) to sway correctly 
 * with the water flow based on global water direction and time.
 */
export const patchWaterVegetationMaterial = <T extends THREE.Material>(material: T): T => {
    material.userData.waterUniforms = SHARED_WATER_VEG_UNIFORMS;

    material.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = SHARED_WATER_VEG_UNIFORMS.uTime;
        shader.uniforms.uWaterDirection = SHARED_WATER_VEG_UNIFORMS.uWaterDirection;
        shader.uniforms.uWaveStrength = SHARED_WATER_VEG_UNIFORMS.uWaveStrength;

        shader.vertexShader = `
            uniform float uTime;
            uniform vec2 uWaterDirection;
            uniform float uWaveStrength;
            ${shader.vertexShader}
        `.replace(
            '#include <begin_vertex>',
            `
            #include <begin_vertex>
            
            float h = abs(position.y);
            float bend = (h * 0.15) + (h * h * 0.03); 

            #ifdef USE_INSTANCING
                mat4 instanceWorldMatrix = modelMatrix * instanceMatrix;
            #else
                mat4 instanceWorldMatrix = modelMatrix;
            #endif

            vec4 wPos = instanceWorldMatrix * vec4(position, 1.0);
            
            float waveScale = 0.45;
            float phaseXZ = wPos.x + wPos.z;
            
            float flowVelocity = cos(phaseXZ * waveScale - uTime * 1.0);
            float crossVelocity = cos(phaseXZ * 0.7 - uTime * 0.8);

            float waveSway = flowVelocity * (0.6 * uWaveStrength);
            float crossSway = crossVelocity * (0.25 * uWaveStrength);

            // Calculate directional offset
            vec3 worldOffset = vec3(
                uWaterDirection.x * waveSway - uWaterDirection.y * crossSway, 
                0.0, 
                uWaterDirection.y * waveSway + uWaterDirection.x * crossSway
            ) * bend;
            
            // Inverse transform back to local space
            mat3 m = mat3(instanceWorldMatrix);
            vec3 scaleSq = vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
            mat3 invMat = transpose(mat3(m[0] / scaleSq.x, m[1] / scaleSq.y, m[2] / scaleSq.z));

            transformed += invMat * worldOffset;
            `
        );
    };

    material.customProgramCacheKey = () => 'water_veg_mat_' + material.uuid;
    material.needsUpdate = true;
    return material;
};
