import * as THREE from 'three';
import { ParticlePoolState } from '../pools/ParticlePool';
import { POOL_PARTICLE_MAX } from '../../content/constants';
import { MATERIALS, GEOMETRY } from '../../utils/assets';

/**
 * Instanced Particle Renderer (Phase 10)
 * 
 * Bypasses high-level Three.js abstractions by directly mutating the instanceMatrix buffer.
 * Achieves significant performance gains by eliminating Matrix4 object creation and setMatrixAt overhead.
 */
export class ParticleRenderer {
    private instancedMesh: THREE.InstancedMesh;
    private _prevCount: number = -1;

    constructor(scene: THREE.Scene) {
        this.instancedMesh = new THREE.InstancedMesh(
            GEOMETRY.flame,
            MATERIALS.flamethrower_flame,
            POOL_PARTICLE_MAX
        );

        // Optimizations
        this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.instancedMesh.frustumCulled = false; // Always render, we manage visibility via count
        this.instancedMesh.renderOrder = 100;    // Render over other objects
        this.instancedMesh.count = 0;
        this.instancedMesh.visible = false;

        // Initialize instance colors
        this.instancedMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(POOL_PARTICLE_MAX * 3), 3);
        this.instancedMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);

        scene.add(this.instancedMesh);
    }

    /**
     * Updates the WebGL buffer directly from the SoA pool.
     * ZERO-GC: No allocations, partial GPU buffer uploads via addUpdateRange.
     */
    render() {
        const pool = ParticlePoolState;
        const count = pool.activeCount;

        // Early-out: 0 draw calls & 0 PCIe buffer uploads when no particles are active!
        if (count === 0) {
            if (this._prevCount !== 0) {
                this.instancedMesh.count = 0;
                this.instancedMesh.visible = false;
                this._prevCount = 0;
            }
            return;
        }

        this.instancedMesh.visible = true;
        this.instancedMesh.count = count;
        this._prevCount = count;

        const matrixArray = this.instancedMesh.instanceMatrix.array;
        const colorArray = this.instancedMesh.instanceColor!.array as Float32Array;

        for (let i = 0; i < count; i++) {
            const s = pool.scale[i];
            if (isNaN(s) || isNaN(pool.posX[i])) continue;

            const offset = i * 16;

            matrixArray[offset + 0] = s;
            matrixArray[offset + 1] = 0;
            matrixArray[offset + 2] = 0;
            matrixArray[offset + 3] = 0;

            matrixArray[offset + 4] = 0;
            matrixArray[offset + 5] = s;
            matrixArray[offset + 6] = 0;
            matrixArray[offset + 7] = 0;

            matrixArray[offset + 8] = 0;
            matrixArray[offset + 9] = 0;
            matrixArray[offset + 10] = s;
            matrixArray[offset + 11] = 0;

            matrixArray[offset + 12] = pool.posX[i];
            matrixArray[offset + 13] = pool.posY[i];
            matrixArray[offset + 14] = pool.posZ[i];
            matrixArray[offset + 15] = 1;

            const cOffset = i * 3;
            colorArray[cOffset + 0] = pool.colorR[i];
            colorArray[cOffset + 1] = pool.colorG[i];
            colorArray[cOffset + 2] = pool.colorB[i];
        }

        // Partial range GPU upload (only active particles!)
        this.instancedMesh.instanceMatrix.clearUpdateRanges();
        this.instancedMesh.instanceMatrix.addUpdateRange(0, count * 16);
        this.instancedMesh.instanceMatrix.needsUpdate = true;

        this.instancedMesh.instanceColor!.clearUpdateRanges();
        this.instancedMesh.instanceColor!.addUpdateRange(0, count * 3);
        this.instancedMesh.instanceColor!.needsUpdate = true;
    }

    dispose() {
        if (this.instancedMesh.parent) {
            this.instancedMesh.parent.remove(this.instancedMesh);
        }
        this.instancedMesh.dispose();
    }
}
