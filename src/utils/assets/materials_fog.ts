import * as THREE from 'three';

/**
 * Volumetric Fog Uniforms interface
 */
export interface FogUniforms {
    uColor: { value: THREE.Color };
    uTime: { value: number };
    uDensity: { value: number };
    uWind: { value: THREE.Vector2 };
    uWindOffset: { value: THREE.Vector2 };
    uNoiseMap: { value: THREE.Texture | null };
    uDepthTexture: { value: THREE.Texture | null };
    uHasDepth: { value: number };
    uResolution: { value: THREE.Vector2 };
    uCameraNear: { value: number };
    uCameraFar: { value: number };
    uLightPos: { value: THREE.Vector3 };
    uLightColor: { value: THREE.Color };
    uLightRange: { value: number };
    [key: string]: THREE.IUniform;
}

// Pre-baked seamless tileable 256x256 cloud noise texture (generated ONCE — >10x faster than per-pixel FBM!)
let _sharedFogCloudTexture: THREE.DataTexture | null = null;

function getSharedFogCloudTexture(): THREE.DataTexture {
    if (_sharedFogCloudTexture) return _sharedFogCloudTexture;

    const size = 256;
    const data = new Uint8Array(size * size * 4);

    // Periodic 2D value noise helper so edges tile with zero seams
    const hash = (ix: number, iy: number, period: number, seed: number): number => {
        const x = ((ix % period) + period) % period;
        const y = ((iy % period) + period) % period;
        const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
        return n - Math.floor(n);
    };

    const periodicNoise = (u: number, v: number, period: number, seed: number): number => {
        const x = u * period;
        const y = v * period;
        const ix = Math.floor(x);
        const iy = Math.floor(y);
        const fx = x - ix;
        const fy = y - iy;
        const sx = fx * fx * (3.0 - 2.0 * fx);
        const sy = fy * fy * (3.0 - 2.0 * fy);
        const a = hash(ix, iy, period, seed);
        const b = hash(ix + 1, iy, period, seed);
        const c = hash(ix, iy + 1, period, seed);
        const d = hash(ix + 1, iy + 1, period, seed);
        return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
    };

    for (let y = 0; y < size; y++) {
        const v = y / size;
        for (let x = 0; x < size; x++) {
            const u = x / size;
            // R channel: broad billowing cloud banks (4-octave tileable FBM)
            const cloud =
                periodicNoise(u, v, 4, 1.0) * 0.50 +
                periodicNoise(u, v, 8, 2.0) * 0.28 +
                periodicNoise(u, v, 16, 3.0) * 0.14 +
                periodicNoise(u, v, 32, 4.0) * 0.08;
            // G channel: offset wispy detail puffs for counter-drifting modulation
            const wisp =
                periodicNoise(u + 0.37, v + 0.61, 6, 7.0) * 0.55 +
                periodicNoise(u + 0.37, v + 0.61, 12, 8.0) * 0.30 +
                periodicNoise(u + 0.37, v + 0.61, 24, 9.0) * 0.15;

            const idx = (y * size + x) * 4;
            data[idx] = Math.min(255, Math.max(0, Math.round(cloud * 255)));
            data[idx + 1] = Math.min(255, Math.max(0, Math.round(wisp * 255)));
            data[idx + 2] = data[idx];
            data[idx + 3] = 255;
        }
    }

    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    tex.userData.isSharedAsset = true;
    _sharedFogCloudTexture = tex;
    return tex;
}

// Pre-allocated static uniforms (Bypasses THREE.UniformsUtils.clone() overhead)
export const FOG_UNIFORMS: FogUniforms = {
    uColor: { value: new THREE.Color(0.55, 0.65, 0.78) },
    uTime: { value: 0.0 },
    uDensity: { value: 0.45 },
    uWind: { value: new THREE.Vector2(0, 0) },
    uWindOffset: { value: new THREE.Vector2(0, 0) },
    uNoiseMap: { value: null },
    uDepthTexture: { value: null },
    uHasDepth: { value: 0.0 },
    uResolution: { value: new THREE.Vector2(1024, 1024) },
    uCameraNear: { value: 0.1 },
    uCameraFar: { value: 1000.0 },
    uLightPos: { value: new THREE.Vector3(0, 3, 0) },
    uLightColor: { value: new THREE.Color(0xff9944) },
    uLightRange: { value: 18.0 }
};

const vertexShader = `
    varying vec2 vUv;
    varying vec3 vWorldPos;
    varying float vViewZ;

    void main() {
        vUv = uv;

        // Transform plane to horizontal (XZ) with upward (+Y) normal and apply instance scaling
        vec3 localPos = vec3(position.x, 0.0, -position.y);

        vec3 offset = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        float scale = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));

        vWorldPos = offset + (localPos * scale);

        vec4 mvPosition = viewMatrix * vec4(vWorldPos, 1.0);
        vViewZ = mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
    }
`;

const fragmentShader = `
    #include <packing>

    uniform vec3 uColor;
    uniform float uTime;
    uniform float uDensity;
    uniform vec2 uWind;
    uniform vec2 uWindOffset;
    uniform sampler2D uNoiseMap;
    uniform sampler2D uDepthTexture;
    uniform float uHasDepth;
    uniform vec2 uResolution;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform vec3 uLightPos;
    uniform vec3 uLightColor;
    uniform float uLightRange;

    varying vec2 vUv;
    varying vec3 vWorldPos;
    varying float vViewZ;

    float getLinearDepth(vec2 coord) {
        float fragCoordZ = texture2D(uDepthTexture, coord).x;
        return perspectiveDepthToViewZ(fragCoordZ, uCameraNear, uCameraFar);
    }

    void main() {
        // 1. Soft radial mask fading smoothly at the outer perimeter of the mist sheet
        float dist = length(vUv - 0.5);
        float edgeFade = smoothstep(0.5, 0.14, dist);
        if (edgeFade < 0.01) discard;

        // 2. Depth-aware soft intersection when depth texture is active
        float softFade = 1.0;
        if (uHasDepth > 0.5) {
            vec2 screenUV = gl_FragCoord.xy / (uResolution + 0.0001);
            float sceneViewZ = getLinearDepth(screenUV);
            float depthDiff = vViewZ - sceneViewZ;
            softFade = smoothstep(0.0, 2.2, depthDiff);
        }

        // 3. Ultra-fast dual-scrolling pre-baked cloud texture (2 texture taps vs 36 procedural hashes!)
        // Forms distinct drifting cloud banks & soft wispy pockets instead of a flat sheet
        vec2 uvA = vWorldPos.xz * 0.018 + uWindOffset * 0.032 + vec2(uTime * 0.006, -uTime * 0.004);
        vec2 uvB = vWorldPos.xz * 0.031 - uWindOffset * 0.020 + vec2(-uTime * 0.005, uTime * 0.007);
        float cloudA = texture2D(uNoiseMap, uvA).r;
        float cloudB = texture2D(uNoiseMap, uvB).g;
        float billow = smoothstep(0.16, 0.66, cloudA * cloudB * 1.45);
        if (billow < 0.01) discard;

        // 4. Volumetric light scattering (campfire in Camp / flashlight in gameplay)
        float lightDist = distance(vWorldPos, uLightPos);
        float scatter = 1.0 - smoothstep(1.5, max(3.0, uLightRange), lightDist);
        scatter = scatter * scatter;

        // Moonlit winter mist with warm campfire / cold flashlight glow in cloud banks
        vec3 baseMist = max(uColor * 1.45, vec3(0.18, 0.24, 0.33));
        vec3 litColor = mix(baseMist, uLightColor, scatter * 0.72) + uLightColor * (scatter * 0.24);

        float alpha = edgeFade * softFade * billow * uDensity * (1.0 + scatter * 0.45);
        alpha = clamp(alpha, 0.0, 0.38);

        if (alpha < 0.006) discard;

        gl_FragColor = vec4(litColor, alpha);
    }
`;

let _fogMaterial: THREE.ShaderMaterial | null = null;

export const MATERIALS_FOG = {
    getMaterial(): THREE.ShaderMaterial {
        if (!_fogMaterial) {
            FOG_UNIFORMS.uNoiseMap.value = getSharedFogCloudTexture();
            _fogMaterial = new THREE.ShaderMaterial({
                vertexShader,
                fragmentShader,
                transparent: true,
                depthWrite: false,
                depthTest: true, // Hardware depth occlusion directly against the MSAA backbuffer (zero FBO blit pass!)
                side: THREE.DoubleSide,
                blending: THREE.NormalBlending
            });
            _fogMaterial.uniforms = FOG_UNIFORMS;
            _fogMaterial.userData = { isSharedAsset: true };
        }
        return _fogMaterial;
    },

    dispose(): void {
        if (_fogMaterial) {
            _fogMaterial.dispose();
            _fogMaterial = null;
        }
    }
};
