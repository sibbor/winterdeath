import * as THREE from 'three';
import { ZombieModels, ZombieGender, ZombieTexturePreset } from '../../utils/assets/models/ZombieModels';
import { Enemy, EnemyDeathState, EnemyType } from '../../entities/enemies/EnemyTypes';
import { POOL_CORPSE_MAX } from '../../content/constants';
import { ZombieRenderer, getZombieVariantMeta } from './ZombieRenderer';

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
const _tempColor = new THREE.Color();
const _tempQuat = new THREE.Quaternion();
const _tempPos = new THREE.Vector3();
const _tempScale = new THREE.Vector3();
const _tempMat = new THREE.Matrix4();
const _variantMeta = { idHash: 0, isFemale: false, seed: 0, tintHex: 0xffffff };

interface CorpseBucket {
    mesh: THREE.InstancedMesh;
    animAttr: THREE.InstancedBufferAttribute;
    extraAttr: THREE.InstancedBufferAttribute;
    insertIndex: number;
    maxInstances: number;
}

/**
 * CorpseRenderer manages dead enemy bodies using Hardware Instancing across all
 * zombie body types & genders (Walker M/F, Runner M/F, Tank, Bloater).
 * Shares ZombieRenderer's compiled GPU shader (`zombie_instanced_v2`) so frozen
 * ragdoll poses (atkId=7), charred bodies, electrocuted bodies, and face-down
 * floating drowned bodies (atkId=8) transfer 1:1 with ZERO visual pop/snap!
 */
export class CorpseRenderer {
    private buckets: Record<string, CorpseBucket> = {};
    private bucketList: CorpseBucket[] = [];
    private scene: THREE.Scene;
    private maxPerVariant: number;
    private _sharedBoundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 2000);

    constructor(scene: THREE.Scene, maxTotalInstances: number = POOL_CORPSE_MAX) {
        this.scene = scene;
        // Generous per-variant ring buffer capacity (~500 per variant = 3000 total corpses!)
        this.maxPerVariant = Math.max(500, Math.ceil(maxTotalInstances / 4));

        this.createBucket(`${EnemyType.WALKER}_male`, EnemyType.WALKER, 'male', 0, 0);
        this.createBucket(`${EnemyType.WALKER}_female`, EnemyType.WALKER, 'female', 0, 1);
        this.createBucket(`${EnemyType.RUNNER}_male`, EnemyType.RUNNER, 'male', 1, 2);
        this.createBucket(`${EnemyType.RUNNER}_female`, EnemyType.RUNNER, 'female', 1, 0);
        this.createBucket(`${EnemyType.TANK}_male`, EnemyType.TANK, 'male', 2, 1);
        this.createBucket(`${EnemyType.BLOATER}_male`, EnemyType.BLOATER, 'male', 3, 3);
    }

    private createBucket(
        key: string,
        type: EnemyType,
        gender: ZombieGender,
        styleId: number,
        texPreset: ZombieTexturePreset
    ) {
        const geo = ZombieModels.getGeometry(type, gender).clone();
        const animAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.maxPerVariant * 4), 4);
        animAttr.setUsage(THREE.StaticDrawUsage);
        geo.setAttribute('aAnimParams', animAttr);

        const extraAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.maxPerVariant * 4), 4);
        extraAttr.setUsage(THREE.StaticDrawUsage);
        geo.setAttribute('aAnimExtra', extraAttr);

        // Reuse exact ZombieRenderer material & compiled WebGL program (ZERO extra shader compiles!)
        const mat = ZombieRenderer.createZombieMaterial(styleId, texPreset);
        mat.roughness = 0.88;

        const mesh = new THREE.InstancedMesh(geo, mat, this.maxPerVariant);
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.count = 0;
        mesh.visible = false;
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.maxPerVariant * 3), 3);
        mesh.boundingSphere = this._sharedBoundingSphere;

        this.scene.add(mesh);

        const bucket: CorpseBucket = {
            mesh,
            animAttr,
            extraAttr,
            insertIndex: 0,
            maxInstances: this.maxPerVariant
        };
        this.buckets[key] = bucket;
        this.bucketList.push(bucket);
    }

    /**
     * Toggles shadow casting on all ground corpse buckets live (zero reload required).
     */
    public setCastShadow(enabled: boolean) {
        for (let i = 0; i < this.bucketList.length; i++) {
            this.bucketList[i].mesh.castShadow = enabled;
        }
    }

    /**
     * Re-inserts all instanced corpse meshes into a new scene context.
     */
    public reAttach(scene: THREE.Scene) {
        this.scene = scene;
        for (let i = 0; i < this.bucketList.length; i++) {
            const m = this.bucketList[i].mesh;
            if (m.parent !== scene) scene.add(m);
        }
    }

    private resolveBucket(type: EnemyType, isFemale: boolean): CorpseBucket {
        if (type === EnemyType.WALKER) {
            return this.buckets[isFemale ? '0_female' : '0_male'];
        }
        if (type === EnemyType.RUNNER) {
            return this.buckets[isFemale ? '1_female' : '1_male'];
        }
        if (type === EnemyType.TANK) {
            return this.buckets['2_male'];
        }
        if (type === EnemyType.BLOATER) {
            return this.buckets['3_male'];
        }
        return this.buckets['0_male'];
    }

    /**
     * Freezes a dead Enemy directly into the matching variant bucket with 1:1
     * identical transform, ragdoll/drowned GPU pose, seed, and death-cause coloration.
     */
    public addEnemyCorpse(
        enemy: Enemy,
        finalDeathState: EnemyDeathState,
        forcedColor?: number
    ) {
        getZombieVariantMeta(enemy, enemy.poolId, _variantMeta);
        const bucket = this.resolveBucket(enemy.type, _variantMeta.isFemale);
        if (!bucket) return;

        const idx = bucket.insertIndex;
        const isDrowned = finalDeathState === EnemyDeathState.DROWNED;
        const isBurned = finalDeathState === EnemyDeathState.BURNED;
        const isElectrocuted = finalDeathState === EnemyDeathState.ELECTROCUTED;

        // 1. Exact world transform (Zero-GC matrix composition)
        const s = enemy.originalScale || 1.0;
        const wScale = (enemy.widthScale || 1.0) * s;
        _tempPos.copy(enemy.mesh.position);
        _tempScale.set(wScale, s, wScale);
        _tempMat.compose(_tempPos, enemy.mesh.quaternion, _tempScale);
        bucket.mesh.setMatrixAt(idx, _tempMat);

        // 2. Exact frozen GPU pose attributes matching ZombieRenderer's final death frame
        const ragDir = isDrowned ? 1.0 : (enemy.mesh.userData?._ragDir ?? (enemy.fallForward ? 1.0 : -1.0));
        const atkId = isDrowned ? 8.0 : 7.0;
        const atkProg = isDrowned ? 1.0 : 1.5; // 1.5 = 100% settled static ragdoll limbs (zero bounce)
        const shambleRoll = enemy.type === EnemyType.BLOATER ? 1.45 : (enemy.type === EnemyType.TANK ? 1.2 : 1.0);

        bucket.animAttr.setXYZW(idx, 0.0, ragDir, 0.0, _variantMeta.seed);
        bucket.extraAttr.setXYZW(idx, 0.0, atkId, atkProg, shambleRoll);

        // 3. Death-cause authentic coloration (Zero-GC, matches ZombieRenderer's end-of-death color!)
        if (forcedColor !== undefined) {
            _tempColor.setHex(forcedColor);
        } else if (isBurned) {
            // Deep charred charcoal (matches ZombieRenderer's charProg=1.0: tint * 0.10)
            _tempColor.setHex(_variantMeta.tintHex).multiplyScalar(0.11);
        } else if (isElectrocuted) {
            // Singed darkened corpse (matches ZombieRenderer's end of electrocution: tint * 0.45)
            _tempColor.setHex(_variantMeta.tintHex).multiplyScalar(0.45);
        } else if (isDrowned) {
            // Pale cold waterlogged corpse
            _tempColor.setHex(_variantMeta.tintHex).multiplyScalar(0.76);
            _tempColor.b = Math.min(1.0, _tempColor.b * 1.08);
        } else {
            // Shot / fallen corpse — slightly cooled tint so it blends seamlessly with frozen ragdoll
            _tempColor.setHex(_variantMeta.tintHex).multiplyScalar(0.84);
        }
        bucket.mesh.setColorAt(idx, _tempColor);

        // 4. Advance circular buffer pointer
        bucket.insertIndex = (bucket.insertIndex + 1) % bucket.maxInstances;
        if (bucket.mesh.count < bucket.maxInstances) {
            bucket.mesh.count++;
        }
        bucket.mesh.visible = true;

        bucket.mesh.instanceMatrix.clearUpdateRanges();
        bucket.mesh.instanceMatrix.addUpdateRange(idx * 16, 16);
        bucket.mesh.instanceMatrix.needsUpdate = true;
        if (bucket.mesh.instanceColor) {
            bucket.mesh.instanceColor.clearUpdateRanges();
            bucket.mesh.instanceColor.addUpdateRange(idx * 3, 3);
            bucket.mesh.instanceColor.needsUpdate = true;
        }
        bucket.animAttr.clearUpdateRanges();
        bucket.animAttr.addUpdateRange(idx * 4, 4);
        bucket.animAttr.needsUpdate = true;
        bucket.extraAttr.clearUpdateRanges();
        bucket.extraAttr.addUpdateRange(idx * 4, 4);
        bucket.extraAttr.needsUpdate = true;
    }

    /**
     * Legacy generic signature kept for compatibility with any direct position/rotation callers.
     */
    public addCorpse(
        position: THREE.Vector3,
        rotation: THREE.Euler | THREE.Quaternion,
        scale: number,
        widthScale: number = 1.0,
        colorHex?: number,
        isFloating: boolean = false,
        type: EnemyType = EnemyType.WALKER,
        isFemale: boolean = false
    ) {
        const bucket = this.resolveBucket(type, isFemale);
        if (!bucket) return;

        const idx = bucket.insertIndex;
        const wScale = widthScale * scale;
        _tempScale.set(wScale, scale, wScale);
        if ((rotation as THREE.Euler).isEuler) {
            _tempQuat.setFromEuler(rotation as THREE.Euler);
            _tempMat.compose(position, _tempQuat, _tempScale);
        } else {
            _tempMat.compose(position, rotation as THREE.Quaternion, _tempScale);
        }
        bucket.mesh.setMatrixAt(idx, _tempMat);

        const seed = (position.x * 0.37 + position.z * 0.23) + idx * 1.6180339;
        bucket.animAttr.setXYZW(idx, 0.0, 1.0, 0.0, seed);
        bucket.extraAttr.setXYZW(idx, 0.0, isFloating ? 8.0 : 7.0, isFloating ? 1.0 : 1.5, 1.0);

        if (colorHex !== undefined) {
            _tempColor.setHex(colorHex).multiplyScalar(0.75);
        } else {
            _tempColor.setHex(0xcccccc);
        }
        bucket.mesh.setColorAt(idx, _tempColor);

        bucket.insertIndex = (bucket.insertIndex + 1) % bucket.maxInstances;
        if (bucket.mesh.count < bucket.maxInstances) {
            bucket.mesh.count++;
        }
        bucket.mesh.visible = true;

        bucket.mesh.instanceMatrix.clearUpdateRanges();
        bucket.mesh.instanceMatrix.addUpdateRange(idx * 16, 16);
        bucket.mesh.instanceMatrix.needsUpdate = true;
        if (bucket.mesh.instanceColor) {
            bucket.mesh.instanceColor.clearUpdateRanges();
            bucket.mesh.instanceColor.addUpdateRange(idx * 3, 3);
            bucket.mesh.instanceColor.needsUpdate = true;
        }
        bucket.animAttr.clearUpdateRanges();
        bucket.animAttr.addUpdateRange(idx * 4, 4);
        bucket.animAttr.needsUpdate = true;
        bucket.extraAttr.clearUpdateRanges();
        bucket.extraAttr.addUpdateRange(idx * 4, 4);
        bucket.extraAttr.needsUpdate = true;
    }

    /**
     * Updates shader time uniform for all corpse variants so floating drowned corpses
     * smoothly bob and sway their hanging limbs on the water surface.
     */
    public update(renderTime: number) {
        const sec = renderTime * 0.001;
        for (let i = 0; i < this.bucketList.length; i++) {
            const b = this.bucketList[i];
            if (b.mesh.count === 0) continue;
            const mat = b.mesh.material as THREE.MeshStandardMaterial;
            if (mat.userData.uTime) mat.userData.uTime.value = sec;
        }
    }

    /**
     * Resets all corpses cleanly across all variants.
     */
    public clear() {
        for (let i = 0; i < this.bucketList.length; i++) {
            const b = this.bucketList[i];
            b.insertIndex = 0;
            b.mesh.count = 0;
            b.mesh.visible = false;
            b.mesh.instanceMatrix.needsUpdate = true;
        }
    }

    /**
     * Full cleanup of GPU resources.
     */
    public destroy() {
        for (let i = 0; i < this.bucketList.length; i++) {
            const b = this.bucketList[i];
            this.scene.remove(b.mesh);
            b.mesh.geometry.dispose();
            b.mesh.dispose();
            if (b.mesh.material instanceof THREE.Material) {
                b.mesh.material.dispose();
            }
        }
        this.buckets = {};
        this.bucketList = [];
    }
}
