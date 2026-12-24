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
            const res = Math.min(128, Math.max(32, Math.floor(Math.max(width, depth) * 0.8)));
            const w = shape === WaterShape.CIRCLE ? Math.max(width, depth) : width;
            const d = shape === WaterShape.CIRCLE ? Math.max(width, depth) : depth;
            geo = new THREE.PlaneGeometry(w, d, res, res);
            geo.rotateX(-Math.PI / 2);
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
    uLightPosition: { value: THREE.Vector3 };
    uSkyLightColor: { value: THREE.Color };
    uSkyLightIntensity: { value: number };
    uWaterDirection: { value: THREE.Vector2 };
    uNoiseTexture: { value: THREE.Texture };
    uFlashlightPos: { value: THREE.Vector4 };
    uFlashlightDir: { value: THREE.Vector4 };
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

            // 1. Water Column / Splash Geyser (strong impacts/explosions)
            if (rip.w > 1.5 && age > 0.0 && age < 1200.0) {
                float progress = age / 1200.0;
                float colHeight = sin(progress * 3.14159) * (rip.w * 2.8);
                float colRadius = 0.55 + (1.0 - progress) * (rip.w * 0.65);

                if (d < colRadius) {
                    float radialFactor = 1.0 - (d / colRadius);
                    float colNoise = texture2D(uNoiseTexture, worldPosition.xz * 0.15 + vec2(0.0, uTime * 2.0)).r;
                    columnSum += colHeight * radialFactor * (0.65 + colNoise * 0.7);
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

        vWaveHeight = baseWave + clamp(rippleSum * 0.34, -0.65, 0.65) + columnSum + (noiseDetail * 0.06) * edgeDampen;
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
    uniform vec2 uPlaneSize;
    uniform float uIsCircle;
    uniform float uWaterDepth;
    uniform sampler2D uNoiseTexture;
    uniform vec4 uFlashlightPos; // xyz = pos, w = range
    uniform vec4 uFlashlightDir; // xyz = dir, w = intensity (0 = off)

    varying vec2 vUV;
    varying vec3 vViewPosition;
    varying vec3 vWorldPos;
    varying vec3 vLocalPos;
    varying float vWaveHeight;

    // AquaLibra GPU value noise & intersecting caustic web
    float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vnoise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i), b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    float evalWaterCaustic(vec3 wp, vec2 flowVel, float t) {
        vec2 q = wp.xz * 1.45 - flowVel * 0.18;
        float w1 = 0.5 * (sin(q.x + sin(q.y * 0.9 - t * 1.25) * 0.9 + t * 1.15)
                        + sin(q.x + cos(q.y * 1.1 + t * 1.10) * 0.9 - t * 1.15));
        float w2 = 0.5 * (cos(q.y * 1.15 + cos(q.x * 0.85 + t * 1.20) * 0.9 - t * 1.10)
                        + cos(q.y * 1.15 + sin(q.x * 0.95 - t * 1.35) * 0.9 + t * 1.10));
        float net = pow(clamp(1.0 - abs(w1 + w2) * 0.62, 0.0, 1.0), 3.0);
        float rib = pow(abs(w1 * w2), 1.85);
        return net * 0.82 + rib * 0.70;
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

        // Geometric surface normal from world derivatives
        vec3 fdx = dFdx(vWorldPos);
        vec3 fdy = dFdy(vWorldPos);
        vec3 geoN = normalize(cross(fdx, fdy));

        // AquaLibra Two-Phase Flow Map: continuous advection along wind/current without UV stretching
        vec2 flowVel = (length(uWaterDirection) > 0.001 ? normalize(uWaterDirection) : vec2(1.0, 0.0)) * (0.45 + uWaveStrength * 0.55);
        float ph1 = fract(uTime * 0.65);
        float ph2 = fract(uTime * 0.65 + 0.5);
        float bw = abs(2.0 * ph1 - 1.0);
        float n1 = vnoise(vWorldPos.xz * 2.2 - flowVel * ph1 * 1.4);
        float n2 = vnoise(vWorldPos.xz * 2.2 - flowVel * ph2 * 1.4 + 17.3);
        float fl = mix(n1, n2, bw);
        float n1b = vnoise(vWorldPos.xz * 2.2 + vec2(7.1, 3.7) - flowVel * ph1 * 1.4);
        float n2b = vnoise(vWorldPos.xz * 2.2 + vec2(7.1, 3.7) - flowVel * ph2 * 1.4 + 17.3);
        float flb = mix(n1b, n2b, bw);

        // Standing micro-shimmer + flow-perturbed normal
        float ax = sin(dot(vWorldPos.xz, vec2(2.3, 1.2)) + uTime * 1.05) * 0.025 + sin(dot(vWorldPos.xz, vec2(-1.8, 2.7)) - uTime * 1.15) * 0.02;
        float az = cos(dot(vWorldPos.xz, vec2(1.3, -2.5)) + uTime * 1.10) * 0.025 + cos(dot(vWorldPos.xz, vec2(2.8, 1.7)) - uTime * 1.20) * 0.02;
        vec3 normal = normalize(geoN + vec3(ax + (fl - 0.5) * 0.16, 0.0, az + (flb - 0.5) * 0.16));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 lightDir = normalize(uLightPosition);
        vec3 halfDir = normalize(lightDir + viewDir);

        // AquaLibra Dual Specular + Fresnel + Wave-Slope Relief
        float lightDot = max(dot(normal, lightDir), 0.0);
        float specBroad = pow(max(dot(normal, halfDir), 0.0), 16.0);
        float specSharp = pow(max(dot(normal, halfDir), 0.0), 58.0);
        float fres = pow(1.0 - max(dot(normal, viewDir), 0.0), 3.2);
        float waveRelief = dot(normal.xz, normalize(lightDir.xz + vec2(1e-5)));

        // Beer-Lambert depth color + AquaLibra caustics
        vec3 deepColor = uBaseColor * 0.55;
        vec3 waterColor = mix(uShallowColor, deepColor, pow(depthFactor, 0.72));
        float cPat = evalWaterCaustic(vWorldPos, flowVel, uTime);
        waterColor += (uShallowColor * 0.55 + uSkyLightColor * 0.45) * cPat * (1.0 - depthFactor * 0.55) * (0.28 + uSkyLightIntensity * 0.30);

        // Slope relief + Fresnel sky reflection + dual specular
        vec3 skyRefl = mix(vec3(0.45, 0.72, 0.95), uSkyLightColor, 0.65) * max(0.35, uSkyLightIntensity);
        waterColor += vec3(0.18, 0.34, 0.46) * clamp(waveRelief * 1.2, -0.14, 0.36) * max(0.3, uSkyLightIntensity);
        waterColor = mix(waterColor, skyRefl, clamp(fres * (0.52 + length(normal.xz) * 1.2), 0.0, 0.78));
        waterColor += (uSkyLightColor * 0.6 + vec3(0.4)) * (specBroad * 0.24 + specSharp * 0.82) * max(0.35, uSkyLightIntensity);

        // AquaLibra Dynamic Cone Light Glow on Water (Player Flashlight casts shimmering caustics & crest glints!)
        if (uFlashlightDir.w > 0.01) {
            vec3 Lvec = uFlashlightPos.xyz - vWorldPos;
            float lDist = length(Lvec);
            vec3 L = Lvec / max(0.001, lDist);
            float dirH = dot(normalize(vec3(-L.x, 0.0, -L.z) + vec3(0.0, 0.0, 1e-5)), normalize(vec3(uFlashlightDir.x, 0.0, uFlashlightDir.z) + vec3(0.0, 0.0, 1e-5)));
            float cone = smoothstep(0.55, 0.92, dirH);
            float atten = (1.0 / (1.0 + 0.04 * lDist + 0.008 * lDist * lDist)) * (1.0 - smoothstep(2.0, uFlashlightPos.w, lDist));
            vec3 Hfl = normalize(L + viewDir);
            float flSpec = pow(max(dot(normal, Hfl), 0.0), 24.0) * 0.95;
            float flEnergy = cone * atten * uFlashlightDir.w;
            waterColor += vec3(0.52, 0.88, 1.0) * flEnergy * (0.26 + cPat * 0.52 + flSpec * 0.90);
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
        float edgeN1 = vnoise(vWorldPos.xz * 2.4 - vec2(uTime * 0.14, -uTime * 0.11) + vec2(fl * 0.6, flb * 0.6));
        float edgeN2 = vnoise(vWorldPos.xz * 5.2 + vec2(uTime * 0.08, uTime * 0.10));
        float foamNoise = edgeN1 * 0.68 + edgeN2 * 0.32;

        float objFoam = smoothstep(0.26, 0.72, objProximity * (0.45 + 0.65 * foamNoise));
        float breathe = sin(uTime * 0.85) * 0.22;
        float shoreBand = 1.0 - smoothstep(0.0, 1.7 + breathe, distToEdge);
        float shoreFoam = shoreBand * smoothstep(0.28, 0.78, foamNoise) * 0.85;

        float finalFoam = clamp(shoreFoam + objFoam + crestFoam * 0.65, 0.0, 1.0);
        vec3 finalColor = mix(waterColor, uFoamColor, finalFoam * 0.88);

        float defaultOpacity = clamp(0.42 + 0.36 * depthFactor + fres * 0.20 + finalFoam * 0.26, 0.32, 0.92);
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
    shape: WaterShape = WaterShape.RECT
): THREE.ShaderMaterial {
    const mat = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide
    });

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
        uLightPosition: { value: _mkV3(10, 20, 10) },
        uSkyLightColor: { value: new THREE.Color(0xffffff) },
        uSkyLightIntensity: { value: 1.0 },
        uWaterDirection: { value: _mkV2(1, 0) },
        uNoiseTexture: { value: TEXTURES.water_ripple || dummyNoise },
        uFlashlightPos: { value: new THREE.Vector4(0, 2, 0, 26) },
        uFlashlightDir: { value: new THREE.Vector4(0, 0, 1, 0) }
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
