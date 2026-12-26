import * as THREE from 'three';
import { TREE_WIND_UNIFORMS } from './materials_wind';

/**
 * Shared Zero-GC GPU Wind-Driven Hair Material for long-haired characters (Esmeralda)
 * and long-haired undead bosses (Valvväktaren).
 *
 * - Completely STILL when there is no wind (uWind = 0) and the character is not running/moving.
 * - Driven directly by WindSystem (TREE_WIND_UNIFORMS.uWind) in Camp & Sectors, plus running inertia!
 * - Roots stay firmly pinned (hFlex = (1 - uv.y)^2.5) while tips trail & flow naturally.
 */

export const HAIR_UNIFORMS = {
    uTime: { value: 0 },
    // Shared directly with WindSystem's live wind vector (Zero-GC, automatic Camp & Sector wind sync!)
    uWind: TREE_WIND_UNIFORMS.uWind,
    uMotionSpeed: { value: 0.0 },
};

let _hairStrandTex: THREE.CanvasTexture | null = null;

function getHairStrandTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    if (_hairStrandTex) return _hairStrandTex;

    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Neutral light base so material.color tints any hair color (jet black, copper-ginger, dead violet-grey)
    ctx.fillStyle = '#dcdcdc';
    ctx.fillRect(0, 0, size, size);

    // Fine vertical flowing hair strands with subtle tonal variation
    let seed = 4242;
    const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
    };

    for (let x = 0; x < size; x += 2) {
        const shade = 192 + Math.floor(rand() * 58);
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(x, 0, 2, size);
    }

    // Soft anisotropic-style sheen highlight band across upper-mid strands
    const sheen = ctx.createLinearGradient(0, 0, 0, size);
    sheen.addColorStop(0.0, 'rgba(0,0,0,0.22)');    // Slightly darker at root
    sheen.addColorStop(0.28, 'rgba(255,255,255,0.22)'); // Soft silky sheen
    sheen.addColorStop(0.42, 'rgba(255,255,255,0.06)');
    sheen.addColorStop(0.75, 'rgba(0,0,0,0.08)');
    sheen.addColorStop(1.0, 'rgba(0,0,0,0.24)');    // Softly shaded tips
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    _hairStrandTex = tex;
    return tex;
}

export interface HairMaterialOptions {
    color: number;
    roughness?: number;
    swayAmp?: number;
    invertRoot?: boolean; // Set true if cone tip is at top (uv.y = 1) and dangling base is at bottom (uv.y = 0)
}

let _lastHairFrameTime = -1;
let _frameMaxHairMotion = 0;

export const HairShader = {
    /**
     * Updates global hair motion & time once per frame (Zero-GC).
     * Accumulates the maximum movement speed across all characters updating within the same frame
     * so a stationary NPC updating after Esmeralda never cancels her running hair flow!
     * Wind vector is driven automatically by WindSystem via TREE_WIND_UNIFORMS.uWind.
     */
    update(timeSec: number, motionSpeed = 0) {
        if (Math.abs(timeSec - _lastHairFrameTime) > 0.0005) {
            _lastHairFrameTime = timeSec;
            _frameMaxHairMotion = motionSpeed;
        } else if (motionSpeed > _frameMaxHairMotion) {
            _frameMaxHairMotion = motionSpeed;
        }
        const effectiveMotion = _frameMaxHairMotion;
        HAIR_UNIFORMS.uTime.value = timeSec;
        // Smooth motion-drag blend so hair trails backward when walking/running and settles completely still when stopped
        HAIR_UNIFORMS.uMotionSpeed.value += (effectiveMotion - HAIR_UNIFORMS.uMotionSpeed.value) * 0.14;
        if (effectiveMotion === 0 && HAIR_UNIFORMS.uMotionSpeed.value < 0.002) {
            HAIR_UNIFORMS.uMotionSpeed.value = 0;
        }
    },

    /**
     * Creates a soft, smooth-shaded WindMaterial with GPU wind + running-inertia hair animation.
     */
    createMaterial(opts: HairMaterialOptions): THREE.MeshStandardMaterial {
        const swayAmp = opts.swayAmp ?? 0.085;
        const mat = new THREE.MeshStandardMaterial({
            color: opts.color,
            map: getHairStrandTexture() || null,
            roughness: opts.roughness ?? 0.56,
            metalness: 0.04,
            side: THREE.DoubleSide,
            flatShading: false, // Smooth shading for soft, flowing hair!
        });

        mat.userData.uHairSway = { value: swayAmp };
        mat.userData.windUniforms = TREE_WIND_UNIFORMS;
        mat.customProgramCacheKey = () => (opts.invertRoot ? 'hair_wind_inv_v2' : 'hair_wind_v2');

        mat.onBeforeCompile = (shader) => {
            shader.uniforms.uHairTime = HAIR_UNIFORMS.uTime;
            shader.uniforms.uHairWind = HAIR_UNIFORMS.uWind;
            shader.uniforms.uHairMotion = HAIR_UNIFORMS.uMotionSpeed;
            shader.uniforms.uHairSway = mat.userData.uHairSway;

            shader.vertexShader = `
                uniform float uHairTime;
                uniform vec2 uHairWind;
                uniform float uHairMotion;
                uniform float uHairSway;
                ${shader.vertexShader}
            `.replace(
                '#include <begin_vertex>',
                `
                #include <begin_vertex>
                // Root stays firmly pinned at top (uv.y = 1.0); tips at bottom (uv.y = 0.0) react ONLY to wind or running!
                float hFlex = clamp(${opts.invertRoot ? 'uv.y' : '1.0 - uv.y'}, 0.0, 1.0);
                float hCurve = hFlex * hFlex * sqrt(hFlex);

                float windMag = length(uHairWind);
                float windFactor = clamp(windMag * 5.5, 0.0, 1.8);
                float motionFactor = clamp(uHairMotion, 0.0, 2.0);

                // Strictly ZERO self-motion when calm (wind = 0) and stationary (motion = 0)!
                if ((windFactor + motionFactor) > 0.001 && hCurve > 0.0001) {
                    float strandPhase = position.x * 7.5 + position.z * 5.2;
                    float wave1 = sin(uHairTime * (2.8 + motionFactor * 2.4) + strandPhase - hFlex * 2.4);
                    float wave2 = cos(uHairTime * (4.6 + motionFactor * 3.0) + strandPhase * 1.4 - hFlex * 3.6);
                    float flutter = sin(uHairTime * 8.0 + strandPhase * 2.1) * 0.20;

                    // 1) WindSystem push + gusts along world wind direction
                    if (windFactor > 0.001) {
                        vec2 wDir = uHairWind / max(windMag, 0.0001);
                        float gust = 0.70 + 0.30 * wave1 + 0.15 * wave2;
                        float windPush = uHairSway * 1.45 * windFactor * hCurve;
                        transformed.x += (wDir.x * gust + wave2 * 0.25) * windPush;
                        transformed.z += (wDir.y * gust + flutter * 0.25) * windPush;
                        transformed.y += abs(gust) * windPush * 0.16;
                    }

                    // 2) Running / movement inertia (trails backward -Z & bounces rhythmically with stride)
                    if (motionFactor > 0.001) {
                        float runPush = uHairSway * motionFactor * hCurve;
                        transformed.z -= (0.85 + 0.28 * wave1) * runPush * 1.65;
                        transformed.x += (wave1 * 0.50 + wave2 * 0.28 + flutter) * runPush * 0.70;
                        transformed.y += (0.24 + abs(wave2) * 0.30) * runPush;
                    }
                }
                `
            );
        };

        return mat;
    },
};
