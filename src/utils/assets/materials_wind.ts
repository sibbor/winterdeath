import * as THREE from 'three';

// ============================================================================
// SHARED UNIFORM TYPES & PRE-ALLOCATED STRUCTS
// ============================================================================

/**
 * Canonical typed interface for all wind shader uniforms.
 * Exported so WindSystem can import the type instead of maintaining a local duplicate.
 */
export interface WindUniforms {
    uTime: { value: number };
    uWind: { value: THREE.Vector2 };
    uInteractors: { value: THREE.Vector4[] };
}

const createInteractorsArray = (): THREE.Vector4[] =>
    Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0));

export const TREE_WIND_UNIFORMS: WindUniforms = {
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector2() },
    uInteractors: { value: createInteractorsArray() }
};

export const GRASS_WIND_UNIFORMS: WindUniforms = {
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector2() },
    uInteractors: { value: createInteractorsArray() }
};

export const HEDGE_WIND_UNIFORMS: WindUniforms = {
    uTime: { value: 0 },
    uWind: { value: new THREE.Vector2() },
    uInteractors: { value: createInteractorsArray() }
};

/**
 * Optimized vertex shader injection for trees.
 * Calculates wind deformation in World Space and transforms to Local Space.
 */
export const patchTreeWindMaterial = <T extends THREE.Material>(material: T): T => {
    // Assign pre-allocated shared struct — zero allocation per patch call
    material.userData.windUniforms = TREE_WIND_UNIFORMS;

    material.onBeforeCompile = (shader) => {
        // Bind directly from the pre-allocated struct — no defensive re-allocation needed
        shader.uniforms.uTime = TREE_WIND_UNIFORMS.uTime;
        shader.uniforms.uWind = TREE_WIND_UNIFORMS.uWind;
        shader.uniforms.uInteractors = TREE_WIND_UNIFORMS.uInteractors;

        shader.vertexShader = `
            uniform float uTime;
            uniform vec2 uWind;
            uniform vec4 uInteractors[8];
            ${shader.vertexShader}
        `.replace(
            '#include <begin_vertex>',
            `
            #include <begin_vertex>
            
            #ifdef USE_INSTANCING
                mat4 iMat = modelMatrix * instanceMatrix;
            #else
                mat4 iMat = modelMatrix;
            #endif

            vec4 wPos = iMat * vec4(position, 1.0);
            
            // Calculate height-based bend factor (h=0 at base, h=1 for grass, h=4-7 for trees)
            float h = abs(position.y);
            
            // Non-linear curve (Square Root) gives small objects a "head start" 
            // while tapering off for tall objects.
            // Grass (h=1) -> ~0.8 (Very reactive)
            // Trees (h=5) -> ~1.5 (Tapered, stable)
            float bendFactor = (h * -0.05) + (pow(h, 0.5) * 0.85);

            // Calculate repulsion from interactors
            vec2 bendVec = vec2(0.0);
            float explosionShake = 0.0;
            for (int i = 0; i < 8; i++) {
                vec4 interactor = uInteractors[i];
                if (interactor.w <= 0.01) continue;
                
                vec2 diff = wPos.xz - interactor.xz;
                float d = length(diff);
                if (d < interactor.w) {
                    float pushFactor = 1.0 - (d / interactor.w);
                    float push = pushFactor * 0.45; // Stiffer push for trees
                    vec2 dir = d > 0.001 ? normalize(diff) : vec2(0.0, 1.0);
                    bendVec += dir * push;
                    
                    // Explosions are highly intense short-range triggers.
                    // If the push radius is large (e.g. > 3.0), we shake the tree violently.
                    if (interactor.w > 3.0) {
                        explosionShake += pushFactor * sin(uTime * 35.0 + wPos.x * 5.0) * 0.35;
                    }
                }
            }

            // Combine Wind + Interaction + Cohesive Tree Sway (anchored to tree root so leaves stay locked to branches!)
            vec2 treeRoot = iMat[3].xz;
            float sway = sin(uTime * 1.5 + treeRoot.x * 0.35 + treeRoot.y * 0.35) * 0.1;
            float flutter = cos(uTime * 3.2 + wPos.x * 1.2 + wPos.z * 0.9) * 0.025;
            
            float windStrength = length(uWind);
            vec2 windDir = windStrength > 0.001 ? normalize(uWind) : vec2(0.0, 1.0);
            
            // Prioritize sway along wind direction
            vec3 vWind = vec3(uWind.x, 0.0, uWind.y) * 2.0; 
            vWind += vec3(windDir.x * sway, 0.0, windDir.y * sway) * (0.5 + bendFactor * 0.5);
            vWind += vec3(flutter, 0.0, -flutter) * (0.2 + bendFactor * 0.2); // Perpendicular flutter
            
            // Apply explosion shaking force perpendicular to the push direction or as isotropic wobble
            vec3 vBend = vec3(bendVec.x, 0.0, bendVec.y);
            if (length(bendVec) > 0.001) {
                vec2 perp = vec2(-normalize(bendVec).y, normalize(bendVec).x);
                vBend += vec3(perp.x, 0.0, perp.y) * explosionShake;
            } else {
                vBend += vec3(explosionShake, 0.0, -explosionShake);
            }
            
            // Transform vectors from World Space to the Instance's Local Space
            mat3 basis = mat3(iMat);
            mat3 normalMatrix = mat3(normalize(basis[0]), normalize(basis[1]), normalize(basis[2]));
            mat3 invRot = transpose(normalMatrix);

            vec3 localWind = invRot * vWind;
            vec3 localBend = invRot * vBend;

            // Apply displacement
            transformed.xyz += (localWind + localBend) * bendFactor;
            
            // Subtle "squash" effect when bending to preserve some perceived volume
            transformed.y -= length(localWind.xz + localBend.xz) * bendFactor * 0.2;
            `
        );
    };

    // Force unique cache key to prevent WebGL program collision with unpatched materials
    // This entirely solves the GL_INVALID_OPERATION sampler mismatch!
    material.customProgramCacheKey = () => 'tree_wind_patched_' + material.uuid;
    material.needsUpdate = true;

    return material;
};

/**
 * Specialized wind patch for ground flora (Grass, Flowers, Wheat).
 * Root-anchored so every vertex of a tuft/cluster shares the same wind & interactor direction,
 * preventing twisting or "dancing" when the player runs through foliage.
 */
export const patchGrassWindMaterial = <T extends THREE.Material>(material: T): T => {
    // Assign pre-allocated shared struct — zero allocation per patch call
    material.userData.windUniforms = GRASS_WIND_UNIFORMS;

    material.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = GRASS_WIND_UNIFORMS.uTime;
        shader.uniforms.uWind = GRASS_WIND_UNIFORMS.uWind;
        shader.uniforms.uInteractors = GRASS_WIND_UNIFORMS.uInteractors;

        shader.vertexShader = `
            uniform float uTime;
            uniform vec2 uWind;
            uniform vec4 uInteractors[8];
            ${shader.vertexShader}
        `.replace(
            '#include <begin_vertex>',
            `
            #include <begin_vertex>

            #ifdef USE_INSTANCING
                mat4 iMat = modelMatrix * instanceMatrix;
            #else
                mat4 iMat = modelMatrix;
            #endif

            // Anchor wind & repulsion strictly to the plant's world-space ROOT so blades/stalks
            // bend coherently in one direction instead of twisting/spinning around the player!
            vec2 rootPos = iMat[3].xz;
            float h = max(0.0, position.y);
            float hNorm = clamp(h / 1.5, 0.0, 1.35);
            float bendFactor = pow(hNorm, 1.45) * 0.72;

            // Smooth parting away from nearby players/vehicles (clamped to prevent extreme stretch)
            vec2 bendVec = vec2(0.0);
            for (int i = 0; i < 8; i++) {
                vec4 interactor = uInteractors[i];
                if (interactor.w <= 0.01) continue;

                vec2 diff = rootPos - interactor.xz;
                float d = length(diff);
                if (d < interactor.w) {
                    float t = 1.0 - (d / interactor.w);
                    float push = t * t * 1.15;
                    vec2 dir = d > 0.001 ? (diff / d) : vec2(0.0, 1.0);
                    bendVec += dir * push;
                }
            }
            float bendLen = length(bendVec);
            if (bendLen > 1.2) bendVec *= (1.2 / bendLen);

            // Cohesive wave rolling across the field along the wind direction
            float windStrength = length(uWind);
            vec2 windDir = windStrength > 0.001 ? (uWind / windStrength) : vec2(0.0, 1.0);
            float wavePhase = dot(rootPos, windDir) * 0.22 - uTime * (1.8 + windStrength * 1.6);
            float sway = sin(wavePhase) * 0.14 + sin(wavePhase * 2.1 + rootPos.x * 0.15) * 0.04;

            float windScale = 0.25 + pow(windStrength, 1.6) * 0.85;
            vec3 vWind = vec3(uWind.x, 0.0, uWind.y) * windScale;
            vWind += vec3(windDir.x * sway, 0.0, windDir.y * sway) * (0.35 + windStrength * 0.55);

            vec3 vBend = vec3(bendVec.x, 0.0, bendVec.y);

            // Transform world displacement to instance local space (rotation only)
            mat3 basis = mat3(iMat);
            mat3 normalMatrix = mat3(normalize(basis[0]), normalize(basis[1]), normalize(basis[2]));
            mat3 invRot = transpose(normalMatrix);

            vec3 localDisp = (invRot * (vWind + vBend)) * bendFactor;
            transformed.xyz += localDisp;

            // Arc-length height preservation (subtle dip as stalk bends)
            float dispXZ = length(localDisp.xz);
            transformed.y -= min(h * 0.35, dispXZ * dispXZ * 0.22);
            `
        );
    };

    material.customProgramCacheKey = () => 'grass_wind_patched_' + material.uuid;
    material.needsUpdate = true;

    return material;
};

/**
 * Stiff, root-anchored wind patch for tall Sunflowers.
 * Stem, leaves, petals, and seed head share the exact same root phase & bend cap at crown height (y >= 2.05)
 * so the flower head stays rigidly locked to the stem tip, leans gently with the wind, and parts smoothly
 * without dancing or rotating when the player runs past.
 */
export const patchSunflowerWindMaterial = <T extends THREE.Material>(material: T): T => {
    material.userData.windUniforms = GRASS_WIND_UNIFORMS;

    material.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = GRASS_WIND_UNIFORMS.uTime;
        shader.uniforms.uWind = GRASS_WIND_UNIFORMS.uWind;
        shader.uniforms.uInteractors = GRASS_WIND_UNIFORMS.uInteractors;

        shader.vertexShader = `
            uniform float uTime;
            uniform vec2 uWind;
            uniform vec4 uInteractors[8];
            ${shader.vertexShader}
        `.replace(
            '#include <begin_vertex>',
            `
            #include <begin_vertex>

            #ifdef USE_INSTANCING
                mat4 iMat = modelMatrix * instanceMatrix;
            #else
                mat4 iMat = modelMatrix;
            #endif

            // Strictly root-anchored so stem, petals & center move as one cohesive plant
            vec2 rootPos = iMat[3].xz;

            // Clamp effective bend height at stem crown (y = 2.05) so the entire flower head
            // translates uniformly with the stem tip and NEVER shears or separates from the stalk!
            float h = clamp(position.y, 0.0, 2.05);
            float hNorm = h / 2.05;
            float bendFactor = hNorm * hNorm;

            // Gentle, dignified lean in the wind direction
            float windStrength = length(uWind);
            vec2 windDir = windStrength > 0.001 ? (uWind / windStrength) : vec2(0.0, 1.0);
            float sway = sin(uTime * 1.35 + rootPos.x * 0.18 + rootPos.y * 0.16) * 0.055;
            vec2 windDisp = uWind * (0.22 + windStrength * 0.25) + windDir * sway * (0.4 + windStrength * 0.5);

            // Clamp max wind lean so sunflowers never flop horizontally
            float wLen = length(windDisp);
            if (wLen > 0.42) windDisp *= (0.42 / wLen);

            // Smooth, non-rotating parting when player/vehicle brushes past
            vec2 pushDisp = vec2(0.0);
            for (int i = 0; i < 8; i++) {
                vec4 interactor = uInteractors[i];
                if (interactor.w <= 0.01) continue;

                vec2 diff = rootPos - interactor.xz;
                float d = length(diff);
                if (d < interactor.w) {
                    float t = 1.0 - (d / interactor.w);
                    float push = t * t * 0.72;
                    vec2 dir = d > 0.001 ? (diff / d) : vec2(0.0, 1.0);
                    pushDisp += dir * push;
                }
            }
            float pLen = length(pushDisp);
            if (pLen > 0.78) pushDisp *= (0.78 / pLen);

            vec3 worldDisp = vec3(windDisp.x + pushDisp.x, 0.0, windDisp.y + pushDisp.y) * bendFactor;

            mat3 basis = mat3(iMat);
            mat3 normalMatrix = mat3(normalize(basis[0]), normalize(basis[1]), normalize(basis[2]));
            mat3 invRot = transpose(normalMatrix);

            vec3 localDisp = invRot * worldDisp;
            transformed.xyz += localDisp;

            // Rigid arc-dip at crown height so head stays locked onto stem tip
            float dispXZ = length(localDisp.xz);
            transformed.y -= min(0.32, dispXZ * dispXZ * 0.14);
            `
        );
    };

    material.customProgramCacheKey = () => 'sunflower_wind_patched_' + material.uuid;
    material.needsUpdate = true;

    return material;
};

/**
 * Specialized wind patch for Hedges.
 * Implements high stiffness and a hard clamp on displacement to prevent "spaghetti" swaying 
 * on tall, single-geometry boxes.
 */
export const patchHedgeWindMaterial = <T extends THREE.Material>(material: T): T => {
    // Assign pre-allocated shared struct — zero allocation per patch call
    material.userData.windUniforms = HEDGE_WIND_UNIFORMS;

    material.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = HEDGE_WIND_UNIFORMS.uTime;
        shader.uniforms.uWind = HEDGE_WIND_UNIFORMS.uWind;
        shader.uniforms.uInteractors = HEDGE_WIND_UNIFORMS.uInteractors;

        shader.vertexShader = `
            uniform float uTime;
            uniform vec2 uWind;
            uniform vec4 uInteractors[8];
            ${shader.vertexShader}
        `.replace(
            '#include <begin_vertex>',
            `
            #include <begin_vertex>
            
            #ifdef USE_INSTANCING
                mat4 iMat = modelMatrix * instanceMatrix;
            #else
                mat4 iMat = modelMatrix;
            #endif

            vec4 wPos = iMat * vec4(position, 1.0);
            
            // Hedge Stiffness logic: stiff against ambient wind, responsive parting against entities/vehicles.
            // position.y is 0..1 (from SHARED_GEO.hedgeBox)
            float hHedge = max(0.0, position.y);
            float windFactor = hHedge * 0.05;
            float bendFactor = hHedge * 0.35;

            // Calculate interactor bending (players, family, enemies, vehicles, explosions)
            vec2 bendVec = vec2(0.0);
            float explosionShake = 0.0;
            for (int i = 0; i < 8; i++) {
                vec4 interactor = uInteractors[i];
                if (interactor.w <= 0.01) continue;

                vec2 diff = wPos.xz - interactor.xz;
                float d = length(diff);
                if (d < interactor.w) {
                    float pushFactor = 1.0 - (d / interactor.w);
                    float push = pushFactor * 0.85;
                    vec2 dir = d > 0.001 ? normalize(diff) : vec2(0.0, 1.0);
                    bendVec += dir * push;

                    // Hedges shake on big explosions
                    if (interactor.w > 3.0) {
                        explosionShake += pushFactor * sin(uTime * 40.0 + wPos.x * 12.0) * 0.25;
                    }
                }
            }

            // Global wind vector (scaled for visibility)
            vec3 vWind = vec3(uWind.x, 0.0, uWind.y) * 2.5; 

            // Combine interactor force + shake
            vec3 vBend = vec3(bendVec.x, 0.0, bendVec.y);
            if (length(bendVec) > 0.001) {
                vec2 perp = vec2(-normalize(bendVec).y, normalize(bendVec).x);
                vBend += vec3(perp.x, 0.0, perp.y) * explosionShake;
            } else {
                vBend += vec3(explosionShake, 0.0, -explosionShake);
            }

            // Transform wind and bend to local space
            mat3 basis = mat3(iMat);
            mat3 normalMatrix = mat3(normalize(basis[0]), normalize(basis[1]), normalize(basis[2]));
            mat3 invRot = transpose(normalMatrix);

            vec3 localWind = invRot * vWind;
            vec3 localBend = invRot * vBend;

            // Calculate final displacement and CLAMP it to prevent unrealistic stretching.
            vec3 disp = (localWind * windFactor) + (localBend * bendFactor);
            float maxDisp = 0.35;
            
            // Smoothly clamp the displacement
            float dispLen = length(disp.xz);
            if (dispLen > maxDisp) {
                disp.xz = normalize(disp.xz) * maxDisp;
            }

            transformed.xyz += disp;
            
            // Volume preservation (squash)
            transformed.y -= length(disp.xz) * 0.1;
            `
        );
    };

    material.customProgramCacheKey = () => 'hedge_wind_patched_' + material.uuid;
    material.needsUpdate = true;

    return material;
};
