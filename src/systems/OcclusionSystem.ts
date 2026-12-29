import * as THREE from 'three';
import { System, SystemID } from './System';
import { Enemy, EnemyFlags } from '../entities/enemies/EnemyTypes';
import { GameSessionLogic } from '../game/session/GameSessionLogic';

// --- SHARED GHOST GEOMETRY (one capsule for all entities) ---
const _capsuleGeo = new THREE.CapsuleGeometry(0.35, 1.25, 4, 8);
_capsuleGeo.translate(0, 0.95, 0); // Offset so bottom sits at y=0
_capsuleGeo.userData.isSharedAsset = true;

// --- STENCIL MASK MATERIAL ---
const _stencilMaskMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilFail: THREE.KeepStencilOp,
    stencilZFail: THREE.KeepStencilOp,   // Do NOT write when occluded by mountain
    stencilZPass: THREE.ReplaceStencilOp, // Write 1 when visible
});
_stencilMaskMat.userData.isSharedAsset = true;

// --- GHOST MATERIALS per entity type ---
function makeGhostMat(color: number, opacity: number): THREE.MeshBasicMaterial {
    const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        depthTest: true,
        depthFunc: THREE.GreaterDepth,
        depthWrite: false,
        side: THREE.FrontSide,
        stencilWrite: true, // Krävs i nyare Three.js för att stencilFunc ska läsas
        stencilRef: 1,
        stencilFunc: THREE.NotEqualStencilFunc,
        stencilFail: THREE.KeepStencilOp,
        stencilZFail: THREE.KeepStencilOp,
        stencilZPass: THREE.KeepStencilOp,
    });
    mat.userData.isSharedAsset = true;
    return mat;
}

const _playerGhostMat = makeGhostMat(0x00e5ff, 0.55);  // Cyan
const _familyGhostMat = makeGhostMat(0xffcc44, 0.55);  // Amber
const _enemyGhostMat = makeGhostMat(0xff3030, 0.40);  // Red

const GHOST_TAG = '__xray_ghost__';

// ============================================================================
// Helper: attach stencil mask + ghost capsule to an entity root.
// ============================================================================
function attachGhost(root: THREE.Object3D, ghostMat: THREE.MeshBasicMaterial): void {
    // Guard: avoid double-adding
    for (let i = 0; i < root.children.length; i++) {
        if (root.children[i].userData[GHOST_TAG]) return;
    }

    const ghostRoot = new THREE.Group();
    ghostRoot.userData[GHOST_TAG] = true;

    // Pass 1: Stencil mask — marks visible pixels.
    const maskMesh = new THREE.Mesh(_capsuleGeo, _stencilMaskMat);
    maskMesh.renderOrder = 1;
    // FIX 1: Gör masken något större än själva entiteten/spöket.
    // Detta garanterar att den hamnar FRAMFÖR entityns egen mesh i Z-buffern 
    // och skriver stencil=1 så vi slipper inre "själv-lysande" buggar.
    maskMesh.scale.setScalar(1.2);
    maskMesh.userData[GHOST_TAG] = true;
    ghostRoot.add(maskMesh);

    // Pass 2: Colored ghost — only draws occluded, non-self pixels.
    const ghostMesh = new THREE.Mesh(_capsuleGeo, ghostMat);
    ghostMesh.renderOrder = 2;
    ghostMesh.userData[GHOST_TAG] = true;
    ghostRoot.add(ghostMesh);

    root.add(ghostRoot);
}

// ============================================================================
// Helper: remove ghost group from an entity root.
// ============================================================================
function removeGhost(root: THREE.Object3D): void {
    for (let i = root.children.length - 1; i >= 0; i--) {
        if (root.children[i].userData[GHOST_TAG]) {
            root.remove(root.children[i]);
            return;
        }
    }
}

// ============================================================================
// OcclusionSystem (Instanced Zero-GC Enemy X-Ray Ghosts: 2 draw calls total!)
// ============================================================================
const MAX_ENEMY_GHOSTS = 128;
const _ghostMat4 = new THREE.Matrix4();
const _ghostPos = new THREE.Vector3();
const _ghostQuat = new THREE.Quaternion();
const _ghostScale = new THREE.Vector3();

export class OcclusionSystem implements System {
    readonly systemId = SystemID.OCCLUSION;
    id = 'occlusion';
    enabled = true;
    persistent = false;

    private playerGroup: { current: THREE.Group | null };
    private activeFamilyMembers: { current: Array<{ mesh: THREE.Group }> };
    private _enemyMaskInstanced: THREE.InstancedMesh | null = null;
    private _enemyGhostInstanced: THREE.InstancedMesh | null = null;
    private _prevGhostCount: number = -1;
    private _scene: THREE.Scene | null = null;

    constructor(
        playerGroup: { current: THREE.Group | null },
        activeFamilyMembers: { current: Array<{ mesh: THREE.Group }> },
    ) {
        this.playerGroup = playerGroup;
        this.activeFamilyMembers = activeFamilyMembers;
    }

    private _ensureEnemyGhostMeshes(scene: THREE.Scene) {
        if (!this._enemyMaskInstanced) {
            this._enemyMaskInstanced = new THREE.InstancedMesh(_capsuleGeo, _stencilMaskMat, MAX_ENEMY_GHOSTS);
            this._enemyMaskInstanced.renderOrder = 1;
            this._enemyMaskInstanced.frustumCulled = false;
            this._enemyMaskInstanced.count = 0;
            this._enemyMaskInstanced.visible = false;
            this._enemyMaskInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this._enemyMaskInstanced.userData.isSystemic = true;
        }
        if (!this._enemyGhostInstanced) {
            this._enemyGhostInstanced = new THREE.InstancedMesh(_capsuleGeo, _enemyGhostMat, MAX_ENEMY_GHOSTS);
            this._enemyGhostInstanced.renderOrder = 2;
            this._enemyGhostInstanced.frustumCulled = false;
            this._enemyGhostInstanced.count = 0;
            this._enemyGhostInstanced.visible = false;
            this._enemyGhostInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            this._enemyGhostInstanced.userData.isSystemic = true;
        }
        if (this._enemyMaskInstanced.parent !== scene) scene.add(this._enemyMaskInstanced);
        if (this._enemyGhostInstanced.parent !== scene) scene.add(this._enemyGhostInstanced);
        this._scene = scene;
    }

    public setPrecompileVisible(scene: THREE.Scene, visible: boolean): void {
        this._ensureEnemyGhostMeshes(scene);
        if (this._enemyMaskInstanced && this._enemyGhostInstanced) {
            if (visible) {
                const m = new THREE.Matrix4().makeTranslation(0, -1000, 0);
                this._enemyMaskInstanced.setMatrixAt(0, m);
                this._enemyGhostInstanced.setMatrixAt(0, m);
                this._enemyMaskInstanced.instanceMatrix.needsUpdate = true;
                this._enemyGhostInstanced.instanceMatrix.needsUpdate = true;
                this._enemyMaskInstanced.count = 1;
                this._enemyGhostInstanced.count = 1;
                this._enemyMaskInstanced.visible = true;
                this._enemyGhostInstanced.visible = true;
            } else {
                this._enemyMaskInstanced.count = 0;
                this._enemyGhostInstanced.count = 0;
                this._enemyMaskInstanced.visible = false;
                this._enemyGhostInstanced.visible = false;
            }
        }
    }

    update(session: GameSessionLogic, delta: number, simTime: number, renderTime: number): void {
        const state = session.state;
        const scene = session.engine?.scene;

        // 1. PLAYER ghost
        const playerGroup = this.playerGroup.current;
        if (playerGroup) {
            let hasGhost = false;
            for (let i = 0; i < playerGroup.children.length; i++) {
                if (playerGroup.children[i].userData[GHOST_TAG]) { hasGhost = true; break; }
            }
            if (!hasGhost) attachGhost(playerGroup, _playerGhostMat);
        }

        // 2. FAMILY MEMBER ghosts
        const family = this.activeFamilyMembers.current;
        for (let i = 0; i < family.length; i++) {
            const mesh = family[i].mesh;
            if (!mesh) continue;
            let hasGhost = false;
            for (let j = 0; j < mesh.children.length; j++) {
                if (mesh.children[j].userData[GHOST_TAG]) { hasGhost = true; break; }
            }
            if (!hasGhost) attachGhost(mesh, _familyGhostMat);
        }

        // 3. ENEMY ghosts (Zero-GC InstancedMesh: 2 draw calls total instead of 2*N child meshes + ZERO Set allocation!)
        if (!scene) return;
        this._ensureEnemyGhostMeshes(scene);

        const maskMesh = this._enemyMaskInstanced!;
        const ghostMesh = this._enemyGhostInstanced!;
        const enemies = state.enemies.pool;
        const pPos = state.player.position;
        let count = 0;

        for (let i = 0; i < enemies.length && count < MAX_ENEMY_GHOSTS; i++) {
            const enemy: Enemy = enemies[i];
            if (!enemy || !enemy.mesh || (enemy.statusFlags & EnemyFlags.DEAD) !== 0) continue;

            // Only build ghosts for enemies within visible screen radius (~55m)
            const dx = enemy.mesh.position.x - pPos.x;
            const dz = enemy.mesh.position.z - pPos.z;
            if (dx * dx + dz * dz > 3025) continue;

            const s = enemy.originalScale || 1.0;
            const w = enemy.widthScale || 1.0;
            _ghostPos.copy(enemy.mesh.position);
            _ghostQuat.identity();

            // Stencil mask (1.2x scale to prevent self-glow)
            _ghostScale.set(s * w * 1.2, s * 1.2, s * w * 1.2);
            _ghostMat4.compose(_ghostPos, _ghostQuat, _ghostScale);
            maskMesh.setMatrixAt(count, _ghostMat4);

            // Colored occluded ghost
            _ghostScale.set(s * w, s, s * w);
            _ghostMat4.compose(_ghostPos, _ghostQuat, _ghostScale);
            ghostMesh.setMatrixAt(count, _ghostMat4);
            count++;
        }

        if (count > 0) {
            maskMesh.visible = true;
            ghostMesh.visible = true;
            maskMesh.count = count;
            ghostMesh.count = count;
            maskMesh.instanceMatrix.clearUpdateRanges();
            maskMesh.instanceMatrix.addUpdateRange(0, count * 16);
            maskMesh.instanceMatrix.needsUpdate = true;
            ghostMesh.instanceMatrix.clearUpdateRanges();
            ghostMesh.instanceMatrix.addUpdateRange(0, count * 16);
            ghostMesh.instanceMatrix.needsUpdate = true;
        } else if (this._prevGhostCount !== 0) {
            maskMesh.count = 0;
            ghostMesh.count = 0;
            maskMesh.visible = false;
            ghostMesh.visible = false;
        }
        this._prevGhostCount = count;
    }

    clear(): void {
        const playerGroup = this.playerGroup.current;
        if (playerGroup) removeGhost(playerGroup);

        const family = this.activeFamilyMembers.current;
        for (let i = 0; i < family.length; i++) {
            if (family[i].mesh) removeGhost(family[i].mesh);
        }

        if (this._enemyMaskInstanced) {
            if (this._enemyMaskInstanced.parent) this._enemyMaskInstanced.parent.remove(this._enemyMaskInstanced);
            this._enemyMaskInstanced.dispose();
            this._enemyMaskInstanced = null;
        }
        if (this._enemyGhostInstanced) {
            if (this._enemyGhostInstanced.parent) this._enemyGhostInstanced.parent.remove(this._enemyGhostInstanced);
            this._enemyGhostInstanced.dispose();
            this._enemyGhostInstanced = null;
        }
        this._prevGhostCount = -1;
        this._scene = null;
    }
}
