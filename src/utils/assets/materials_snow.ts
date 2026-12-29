import * as THREE from 'three';

/**
 * Global Zero-GC uniform controlling world-space snow caps & hoarfrost across
 * rooftops, trees, hedges, and vehicles. Automatically driven by EnvironmentManager
 * (1.0 in snow sectors, 0.0 in non-snow sectors like summer or scrapyard).
 */
export const WINTER_SNOW_UNIFORMS = {
    uSnowAmount: { value: 1.0 }
};

export interface WinterSnowOptions {
    /** World-up normal threshold where snow begins to accumulate (0.15 = frosted canopy, 0.38 = roof, 0.62 = car top) */
    threshold?: number;
    /** Softness of the snow transition edge */
    softness?: number;
    /** Maximum snow/hoarfrost blend strength (0..1) */
    strength?: number;
    /** Extra silvery hoarfrost tint on steep/side faces for winter trees & hedges */
    rimFrost?: number;
}

/**
 * Composable GPU snow-cap & hoarfrost shader patch.
 * Safely chains with existing onBeforeCompile hooks (such as wind sway shaders)
 * and adds zero extra draw calls or geometry!
 */
export const patchWinterSnowMaterial = <T extends THREE.Material>(
    material: T,
    options: WinterSnowOptions = {}
): T => {
    const threshold = options.threshold ?? 0.38;
    const softness = options.softness ?? 0.28;
    const strength = options.strength ?? 0.92;
    const rimFrost = options.rimFrost ?? 0.0;

    const prevCompile = material.onBeforeCompile;
    const prevCacheKey = material.customProgramCacheKey;

    material.onBeforeCompile = (shader, renderer) => {
        if (prevCompile) {
            prevCompile.call(material, shader, renderer);
        }

        shader.uniforms.uSnowAmount = WINTER_SNOW_UNIFORMS.uSnowAmount;
        shader.uniforms.uSnowThreshold = { value: threshold };
        shader.uniforms.uSnowSoftness = { value: softness };
        shader.uniforms.uSnowStrength = { value: strength };
        shader.uniforms.uSnowRimFrost = { value: rimFrost };

        // Inject world-space upward normal & world-space noise seed in vertex shader
        shader.vertexShader = `
            varying float vWinterUp;
            varying vec3 vWinterWorldPos;
            ${shader.vertexShader}
        `.replace(
            '#include <beginnormal_vertex>',
            `
            #include <beginnormal_vertex>
            #ifdef USE_INSTANCING
                mat3 wNormMat = mat3(modelMatrix * instanceMatrix);
                vec4 wPosSnow = (modelMatrix * instanceMatrix) * vec4(position, 1.0);
            #else
                mat3 wNormMat = mat3(modelMatrix);
                vec4 wPosSnow = modelMatrix * vec4(position, 1.0);
            #endif
            vec3 wNormSnow = normalize(wNormMat * objectNormal);
            vWinterUp = wNormSnow.y;
            vWinterWorldPos = wPosSnow.xyz;
            `
        );

        // Inject powdery cold snow & hoarfrost blend in fragment shader
        shader.fragmentShader = `
            uniform float uSnowAmount;
            uniform float uSnowThreshold;
            uniform float uSnowSoftness;
            uniform float uSnowStrength;
            uniform float uSnowRimFrost;
            varying float vWinterUp;
            varying vec3 vWinterWorldPos;
            ${shader.fragmentShader}
        `.replace(
            '#include <color_fragment>',
            `
            #include <color_fragment>
            if (uSnowAmount > 0.01) {
                // Subtle spatial break-up so snow edges & hoarfrost look organic, never flat-painted
                float n = fract(sin(dot(floor(vWinterWorldPos.xz * 2.5), vec2(12.9898, 78.233))) * 43758.5453);
                float drift = (n - 0.5) * 0.14;
                float snowMask = smoothstep(uSnowThreshold, uSnowThreshold + uSnowSoftness, vWinterUp + drift);
                float frostMask = uSnowRimFrost * smoothstep(-0.2, 0.45, vWinterUp + drift * 0.6);
                float cover = clamp(max(snowMask * uSnowStrength, frostMask), 0.0, 0.96) * uSnowAmount;
                vec3 snowCol = mix(vec3(0.76, 0.81, 0.88), vec3(0.90, 0.93, 0.97), clamp(vWinterUp, 0.0, 1.0));
                diffuseColor.rgb = mix(diffuseColor.rgb, snowCol, cover);
            }
            `
        ).replace(
            '#include <roughnessmap_fragment>',
            `
            #include <roughnessmap_fragment>
            if (uSnowAmount > 0.01) {
                float rMask = smoothstep(uSnowThreshold, uSnowThreshold + uSnowSoftness, vWinterUp) * uSnowAmount;
                roughnessFactor = mix(roughnessFactor, 0.86, rMask * 0.85);
            }
            `
        );
    };

    const tag = `winter_snow_${threshold.toFixed(2)}_${strength.toFixed(2)}_${rimFrost.toFixed(2)}`;
    material.customProgramCacheKey = () => {
        const base = prevCacheKey ? prevCacheKey.call(material) : '';
        return `${base}_${tag}`;
    };
    material.needsUpdate = true;

    return material;
};
