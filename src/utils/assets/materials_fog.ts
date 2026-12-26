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

// Pre-allocated static uniforms (Bypasses THREE.UniformsUtils.clone() overhead)
export const FOG_UNIFORMS: FogUniforms = {
    uColor: { value: new THREE.Color(0.55, 0.65, 0.78) },
    uTime: { value: 0.0 },
    uDensity: { value: 0.45 },
    uWind: { value: new THREE.Vector2(0, 0) },
    uWindOffset: { value: new THREE.Vector2(0, 0) },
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

        // Transform plane to horizontal (XZ) and apply instance scaling
        vec3 localPos = vec3(position.x, 0.0, position.y);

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

    // Fast GPU 2D value noise for organic billowing winter mist
    float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
    }

    float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    void main() {
        // 1. Soft radial mask for each mist cloud
        float dist = length(vUv - 0.5);
        float edgeFade = smoothstep(0.5, 0.08, dist);
        if (edgeFade < 0.01) discard;

        // 2. Depth-aware soft intersection with world geometry (buildings, trees, ground)
        float softFade = 1.0;
        if (uHasDepth > 0.5) {
            vec2 screenUV = gl_FragCoord.xy / (uResolution + 0.0001);
            float sceneViewZ = getLinearDepth(screenUV);
            float depthDiff = vViewZ - sceneViewZ;
            softFade = smoothstep(0.0, 2.2, depthDiff);
        }

        // 3. Smooth accumulated wind-drifted 2-octave mist fBm (zero jump when wind shifts!)
        vec2 uv1 = vWorldPos.xz * 0.065 + uWindOffset * 0.35;
        vec2 uv2 = vWorldPos.xz * 0.13 - uWindOffset * 0.22 + vec2(uTime * 0.04, -uTime * 0.03);
        float fbm = noise2D(uv1) * 0.65 + noise2D(uv2) * 0.35;
        float mist = smoothstep(0.28, 0.82, fbm);

        // 4. Ground-hugging height attenuation
        float heightFade = smoothstep(6.5, 0.0, vWorldPos.y);

        // 5. Volumetric light scattering (campfire / flashlight glows softly through the mist)
        float lightDist = distance(vWorldPos, uLightPos);
        float scatter = 1.0 - smoothstep(1.0, max(2.0, uLightRange), lightDist);
        scatter = scatter * scatter;

        vec3 litColor = mix(uColor * 1.15, uLightColor, scatter * 0.72) + uLightColor * (scatter * 0.35);

        float alpha = edgeFade * softFade * mist * heightFade * uDensity * (1.0 + scatter * 0.45);
        alpha = clamp(alpha, 0.0, 0.52);

        if (alpha < 0.008) discard;

        gl_FragColor = vec4(litColor, alpha);
    }
`;

let _fogMaterial: THREE.ShaderMaterial | null = null;

export const MATERIALS_FOG = {
    getMaterial(): THREE.ShaderMaterial {
        if (!_fogMaterial) {
            _fogMaterial = new THREE.ShaderMaterial({
                vertexShader,
                fragmentShader,
                transparent: true,
                depthWrite: false,
                depthTest: true, // Hardware depth occlusion directly against the MSAA backbuffer (zero FBO blit pass!)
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
