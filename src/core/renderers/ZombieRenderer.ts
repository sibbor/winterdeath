import * as THREE from 'three';
import { ZombieModels } from '../../utils/assets/models/ZombieModels';
import { ZOMBIE_TYPES, POOL_ZOMBIE_PER_TYPE_MAX } from '../../content/constants';
import { Enemy, AIState, EnemyDeathState, EnemyType } from '../../entities/enemies/EnemyTypes';
import { WeaponID } from '../../entities/player/CombatTypes';
import { COLORS, ENEMY_COLORS } from '../../utils/ui/ColorUtils';

export class ZombieRenderer {
    private meshes: Record<string, THREE.InstancedMesh> = {};
    private _animAttrs: Record<string, THREE.InstancedBufferAttribute> = {};
    private _meshList: THREE.InstancedMesh[] = []; // Cached list for fast O(1) iteration
    private _animAttrList: THREE.InstancedBufferAttribute[] = [];
    private scene: THREE.Scene;
    private maxInstances: number;

    // --- PERFORMANCE SCRATCHPADS ---
    private _tempColor = new THREE.Color();

    // En enorm bounding sphere som säkerställer att horden inte pop:ar, 
    // men tillåter THREE att ignorera hela gruppen om du tittar bort.
    private _sharedBoundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 2000);

    constructor(scene: THREE.Scene, maxInstances: number = POOL_ZOMBIE_PER_TYPE_MAX) {
        this.scene = scene;
        this.maxInstances = maxInstances;

        // Initialize InstancedMeshes for each type (each gets its own cloned geometry so aAnimParams attribute is per-type)
        this.createInstances(EnemyType.WALKER, this.getMat(0));
        this.createInstances(EnemyType.RUNNER, this.getMat(1));
        this.createInstances(EnemyType.TANK, this.getMat(2));
        this.createInstances(EnemyType.BLOATER, this.getMat(3));

        this._updateMeshList();
    }

    private getMat(styleId: number) {
        // Vertex-colored flat-shaded zombie material with true pivot-rotated GPU zombie articulation
        const m = new THREE.MeshStandardMaterial({
            color: 0xffffff,
            vertexColors: true,
            roughness: 0.78,
            metalness: 0.06,
            flatShading: true
        });
        m.userData.uTime = { value: 0 };
        m.userData.uStyle = { value: styleId };
        // Share a single compiled WebGL program across all 4 zombie styles (uStyle is a uniform)
        m.customProgramCacheKey = () => 'zombie_instanced_v1';
        m.onBeforeCompile = (shader) => {
            shader.uniforms.uTime = m.userData.uTime;
            shader.uniforms.uStyle = m.userData.uStyle;
            shader.vertexShader = `
                uniform float uTime;
                uniform float uStyle;
                attribute vec4 aAnimParams;
                ${shader.vertexShader}
            `.replace(
                '#include <begin_vertex>',
                `
                #include <begin_vertex>
                // aAnimParams: x = stable phase, y = moveWeight (0..1.4), z = attackLunge (-0.5..1.0), w = seed
                float zPhase = aAnimParams.x;
                float moveW = aAnimParams.y;
                float atkLunge = aAnimParams.z;
                float zSeed = aAnimParams.w;
                float idleWave = sin(uTime * 2.1 + zSeed);
                float absX = abs(transformed.x);

                // --- 1. LEGS: TRUE HIP & KNEE PIVOT ROTATION (No rubber shearing!) ---
                if (transformed.y < -0.14 && transformed.z < 0.42) {
                    float legMask = smoothstep(0.14, 0.24, -transformed.y)
                        * smoothstep(0.04, 0.11, absX)
                        * (1.0 - smoothstep(0.30, 0.42, transformed.z));
                    float sideSign = transformed.x >= 0.0 ? 1.0 : -1.0;

                    // Style-specific stride: Walker drags right leg (asymmetric limp), Runner high feral pump, Tank stomp, Bloater waddle
                    float limpScale = (uStyle < 0.5 && sideSign > 0.0) ? 0.58 : 1.0;
                    float strideAmp = (uStyle > 0.5 && uStyle < 1.5) ? 0.82 : (uStyle > 1.5 ? 0.45 : 0.62);
                    float hipAngle = sin(zPhase) * sideSign * strideAmp * limpScale * moveW;

                    // Rotate leg around hip pivot (y = -0.15)
                    vec2 hipRel = vec2(transformed.y + 0.15, transformed.z);
                    float ch = cos(hipAngle);
                    float sh = sin(hipAngle);
                    vec2 hipRot = vec2(hipRel.x * ch - hipRel.y * sh, hipRel.x * sh + hipRel.y * ch);

                    // Knee flexion below y = -0.56 around the HIP-ROTATED knee joint (-0.41*ch, -0.41*sh)
                    if (transformed.y < -0.56) {
                        float kneeMask = smoothstep(0.56, 0.68, -transformed.y);
                        float kneeBend = max(0.0, sin(zPhase - 1.1) * sideSign) * 0.72 * limpScale * moveW;
                        vec2 rotatedKnee = vec2(-0.41 * ch, -0.41 * sh);
                        vec2 kneeRel = hipRot - rotatedKnee;
                        float ck = cos(kneeBend);
                        float sk = sin(kneeBend);
                        vec2 kneeRot = vec2(kneeRel.x * ck - kneeRel.y * sk, kneeRel.x * sk + kneeRel.y * ck);
                        hipRot = mix(hipRot, rotatedKnee + kneeRot, kneeMask);
                    }

                    transformed.y = mix(transformed.y, hipRot.x - 0.15, legMask);
                    transformed.z = mix(transformed.z, hipRot.y, legMask);
                }

                // --- 2. UPPER TORSO HUNCH, TWIST & LURCH ---
                if (transformed.y > -0.08) {
                    float torsoMask = smoothstep(-0.08, 0.45, transformed.y);
                    float twistAngle = (sin(zPhase) * 0.18 * moveW) + (idleWave * 0.06);
                    float ct = cos(twistAngle);
                    float st = sin(twistAngle);
                    vec2 xzRot = vec2(transformed.x * ct - transformed.z * st, transformed.x * st + transformed.z * ct);
                    transformed.x = mix(transformed.x, xzRot.x, torsoMask * 0.65);
                    transformed.z = mix(transformed.z, xzRot.y, torsoMask * 0.65);

                    // Forward hunch + attack lunge thrust
                    float hunchZ = (0.08 * moveW + max(0.0, atkLunge) * 0.24) * torsoMask;
                    transformed.z += hunchZ;
                }

                // --- 3. HEAD LOLL & BOB (Asynchronous undead twitch) ---
                if (transformed.y > 0.65 && absX < 0.30) {
                    float headMask = smoothstep(0.65, 0.88, transformed.y);
                    float headLoll = sin(zPhase * 0.5 + zSeed) * 0.08 + idleWave * 0.05;
                    float headNod = sin(zPhase * 2.0 + 0.7) * 0.06 * moveW;
                    transformed.x += headLoll * headMask;
                    transformed.z += headNod * headMask;
                }

                // --- 4. OUTSTRETCHED ARMS: REACHING, CLAWING & ATTACK LUNGE ---
                if (transformed.y > -0.10 && absX > 0.23) {
                    float armMask = smoothstep(0.23, 0.33, absX) * smoothstep(-0.10, 0.15, transformed.y);
                    float reachFactor = clamp((transformed.z - 0.08) / 0.75, 0.0, 1.0);
                    float armSign = transformed.x >= 0.0 ? 1.0 : -1.0;

                    // Alternating clawing/reaching motion + attack slash
                    float reachOsc = sin(zPhase + armSign * 1.4) * moveW;
                    float clawY = (reachOsc * 0.18 + idleWave * 0.05 * armSign) * reachFactor;
                    float clawZ = (cos(zPhase + armSign * 1.4) * 0.14 * moveW + atkLunge * 0.34) * reachFactor;
                    float clawX = (sin(zPhase * 0.5 + zSeed) * 0.06 * armSign) * reachFactor;

                    transformed.x += clawX * armMask;
                    transformed.y += clawY * armMask;
                    transformed.z += clawZ * armMask;
                }
                `
            );
        };
        return m;
    }

    public reAttach(scene: THREE.Scene) {
        this.scene = scene;
        for (let i = 0; i < this._meshList.length; i++) {
            const m = this._meshList[i];
            if (m.parent !== scene) scene.add(m);
        }
    }

    private createInstances(type: EnemyType | string, material: THREE.Material) {

        // Clone geometry wrapper (shares vertex buffers) so each type has its own aAnimParams InstancedBufferAttribute
        const geo = ZombieModels.getGeometry(type).clone();
        const animAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.maxInstances * 4), 4);
        animAttr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aAnimParams', animAttr);
        this._animAttrs[type] = animAttr;

        const mesh = new THREE.InstancedMesh(geo, material, this.maxInstances);
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.count = 0;

        // PRE-ALLOCATE COLOR BUFFER
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.maxInstances * 3), 3);

        mesh.boundingSphere = this._sharedBoundingSphere;

        this.meshes[type] = mesh;
        this.scene.add(mesh);
        this._updateMeshList();
    }

    private _updateMeshList() {
        this._meshList = Object.values(this.meshes);
        this._animAttrList = Object.values(this._animAttrs);
    }

    /**
     * Synchronizes enemy states with hardware instances
     * High-performance loop: Zero new object allocations
     */
    public sync(enemies: Enemy[], time: number) {
        // Update GPU shambling time uniform (Zero-GC)
        const sec = time * 0.001;
        for (let i = 0; i < this._meshList.length; i++) {
            const m = this._meshList[i];
            m.count = 0;
            const mat = m.material as THREE.MeshStandardMaterial;
            if (mat.userData.uTime) mat.userData.uTime.value = sec;
        }

        if (enemies.length === 0) {
            this._finalizeUpdates();
            return;
        }

        // 2. Map enemies to instances
        for (let i = 0; i < enemies.length; i++) {
            const e = enemies[i];

            // Only render enemies in render-ready states (migration to CorpseRenderer handles death)
            if (e.deathState === EnemyDeathState.DEAD) continue;

            const instMesh = this.meshes[e.type];
            if (!instMesh || instMesh.count >= this.maxInstances) continue;

            const idx = instMesh.count;

            // --- MATRIX SYNC ---
            instMesh.setMatrixAt(idx, e.mesh.matrix);

            // --- PER-INSTANCE ZOMBIE ANIMATION PARAMS (Zero-GC) ---
            const animAttr = this._animAttrs[e.type];
            if (animAttr) {
                const idHash = e.id ? e.id.charCodeAt(e.id.length - 1) : 0;
                const seed = (idHash * 1.6180339) + (e.spawnPos ? (e.spawnPos.x * 0.17 + e.spawnPos.z * 0.11) : 0);
                const isMoving = e.state === AIState.CHASE || e.state === AIState.WANDER;
                const moveWeight = isMoving ? (e.type === EnemyType.RUNNER ? 1.32 : 1.0) : 0.0;
                const attackLunge = e.state === AIState.ATTACKING ? 1.0 : (e.state === AIState.ATTACK_CHARGE ? -0.45 : 0.0);
                const phase = ((e.walkTime || 0) * 0.0068) + seed;
                animAttr.setXYZW(idx, phase, moveWeight, attackLunge, seed);
            }

            // --- HIT FLASH LOGIC ---
            // Calculate color based on hit feedback. Arc-Cannon has a unique cyan-white flash.
            const timeSinceHit = time - e.hitTime;
            if (timeSinceHit < 100) {
                if (e.lastDamageType === WeaponID.ARC_CANNON) {
                    this._tempColor.setHex(ENEMY_COLORS.ELECTRIC_ARC_FLASH.num);
                } else {
                    this._tempColor.setHex(ENEMY_COLORS.HIT_FLASH.num);
                }
                instMesh.setColorAt(idx, this._tempColor);
            } else {
                // If not flashing, reset to white (which allows the material base color to show)
                this._tempColor.setHex(COLORS.WHITE.num);
                instMesh.setColorAt(idx, this._tempColor);
            }

            instMesh.count++;
        }

        this._finalizeUpdates();
    }

    /**
     * Notifies WebGL that buffer data has changed
     */
    private _finalizeUpdates() {
        for (let i = 0; i < this._meshList.length; i++) {
            const m = this._meshList[i];
            // Only update GPU buffers if there are instances or if it was recently cleared
            if (m.count > 0 || m.instanceMatrix.needsUpdate) {
                m.instanceMatrix.needsUpdate = true;
                if (m.instanceColor) m.instanceColor.needsUpdate = true;
                const animAttr = this._animAttrList[i];
                if (animAttr) animAttr.needsUpdate = true;
            }
        }
    }

    public destroy() {
        for (let i = 0; i < this._meshList.length; i++) {
            const m = this._meshList[i];
            this.scene.remove(m);
            m.geometry.dispose();
            m.dispose();
            if (m.material instanceof THREE.Material) m.material.dispose();
        }
        this.meshes = {};
        this._animAttrs = {};
        this._meshList = [];
        this._animAttrList = [];
    }
}
