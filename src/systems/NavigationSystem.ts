import * as THREE from 'three';
import { SystemID } from './SystemID';
import { SectorBuildContext } from '../game/session/SectorTypes';
import { Obstacle, ColliderType } from '../core/world/CollisionResolution';

/**
 * Hardened Navigation System
 * High-performance Zero-GC FlowField pathfinding.
 * Grid: 200x200 cells at 2m resolution = 400x400 meters ([-200, +200]).
 * Covers full sector POIs (e.g. Sector 0 SMU at 150, 110) with bounded BFS radius (96m)
 * and player-cell early-out to eliminate periodic CPU stutters.
 */

const GRID_SIZE = 200;
const CELL_SIZE = 2.5;
const INV_CELL_SIZE = 1.0 / CELL_SIZE;
const WORLD_HALF = (GRID_SIZE * CELL_SIZE) * 0.5; // 250m (covers Sector 1 boss arena down to z = -218)
const TOTAL_CELLS = GRID_SIZE * GRID_SIZE;
const MAX_BFS_STEPS = 48; // 48 * 2m = 96m radius around player (cuts BFS cost ~75%)

// Dedicated Flat Memory (Zero-GC / Data-Oriented Design)
const costMap = new Uint8Array(TOTAL_CELLS);
const integrationMap = new Uint16Array(TOTAL_CELLS);
const integrationGen = new Uint16Array(TOTAL_CELLS);
const flowGen = new Uint16Array(TOTAL_CELLS);
const flowX = new Float32Array(TOTAL_CELLS);
const flowZ = new Float32Array(TOTAL_CELLS);

// Fixed-size Queue for BFS (stored as flat indices)
const bfsQueue = new Uint16Array(TOTAL_CELLS);
let queueHead = 0;
let queueTail = 0;

let currentGen = 0;
let lastPlayerIndex = -1;

// Update frequency management
let lastUpdateSimTime = 0;
const UPDATE_INTERVAL = 150;

/**
 * Maps world coordinates to 1D grid index.
 */
const getIndex = (worldX: number, worldZ: number): number => {
    const ix = Math.floor((worldX + WORLD_HALF) * INV_CELL_SIZE);
    const iz = Math.floor((worldZ + WORLD_HALF) * INV_CELL_SIZE);
    if (ix < 0 || ix >= GRID_SIZE || iz < 0 || iz >= GRID_SIZE) return -1;
    return iz * GRID_SIZE + ix;
};

export const NavigationSystem = {
    systemId: SystemID.NAVIGATION,
    id: 'navigation',

    /**
     * Initializes the walkability grid. Scans obstacles and marks cells as impassable.
     */
    init: (ctx: SectorBuildContext) => {
        costMap.fill(0);
        lastPlayerIndex = -1;
        lastUpdateSimTime = 0;

        const streamer = ctx.engine?.systems.worldStreamer;
        if (!streamer) return;

        // Obstacle-centric rasterization across full 400x400m nav domain
        const obsPool = streamer.getObstaclePool();
        const poolIdx = obsPool.nextIndex();
        streamer.getNearbyObstacles(0, 0, WORLD_HALF * 1.45, poolIdx);

        const obstacles = obsPool.getPool(poolIdx);
        const obsLen = obsPool.getCount(poolIdx);

        for (let i = 0; i < obsLen; i++) {
            const obs = obstacles[i];
            if (obs.isMutated) continue;

            let hW = 0;
            let hD = 0;
            if (obs.collider && obs.collider.type === ColliderType.BOX && obs.collider.size) {
                hW = obs.collider.size.x * 0.5;
                hD = obs.collider.size.z * 0.5;
            } else {
                const r = obs.radius || 2.0;
                hW = r;
                hD = r;
            }

            const startX = Math.max(0, Math.floor((obs.position.x - hW + WORLD_HALF) * INV_CELL_SIZE));
            const endX = Math.min(GRID_SIZE - 1, Math.floor((obs.position.x + hW + WORLD_HALF) * INV_CELL_SIZE));
            const startZ = Math.max(0, Math.floor((obs.position.z - hD + WORLD_HALF) * INV_CELL_SIZE));
            const endZ = Math.min(GRID_SIZE - 1, Math.floor((obs.position.z + hD + WORLD_HALF) * INV_CELL_SIZE));

            for (let iz = startZ; iz <= endZ; iz++) {
                const rowOffset = iz * GRID_SIZE;
                const wz = (iz + 0.5) * CELL_SIZE - WORLD_HALF;
                for (let ix = startX; ix <= endX; ix++) {
                    const wx = (ix + 0.5) * CELL_SIZE - WORLD_HALF;
                    if (isCellBlocked(wx, wz, obs)) {
                        costMap[rowOffset + ix] = 255;
                    }
                }
            }
        }

        streamer.resetQueryPools();
    },

    /** Invalidates cached FlowField player cell & throttle timer (e.g. on player respawn). */
    reset: () => {
        lastPlayerIndex = -1;
        lastUpdateSimTime = 0;
    },

    /**
     * Re-calculates the FlowField Wavefront centered on the player.
     * Early-outs if player remains in the same 2m cell; caps BFS at MAX_BFS_STEPS (96m).
     */
    tick: (playerPos: THREE.Vector3, simTime: number) => {
        if (simTime < lastUpdateSimTime + UPDATE_INTERVAL) return;

        const playerIndex = getIndex(playerPos.x, playerPos.z);
        if (playerIndex === -1) return;

        // Zero-cost early-out when player has not moved into a new grid cell
        if (playerIndex === lastPlayerIndex) return;
        lastUpdateSimTime = simTime;
        lastPlayerIndex = playerIndex;

        currentGen = (currentGen + 1) & 0xFFFF;
        if (currentGen === 0) {
            integrationGen.fill(0);
            flowGen.fill(0);
            currentGen = 1;
        }

        queueHead = 0;
        queueTail = 0;

        integrationMap[playerIndex] = 0;
        integrationGen[playerIndex] = currentGen;
        bfsQueue[queueTail++] = playerIndex;

        // Bounded BFS Wavefront (max 96m radius around player)
        while (queueHead < queueTail) {
            const currentIdx = bfsQueue[queueHead++];
            const nextDist = integrationMap[currentIdx] + 1;
            if (nextDist > MAX_BFS_STEPS) continue;

            const curX = currentIdx % GRID_SIZE;
            const curZ = (currentIdx / GRID_SIZE) | 0;

            // Right Neighbor
            if (curX + 1 < GRID_SIZE) {
                const nIdx = currentIdx + 1;
                if (costMap[nIdx] !== 255 && integrationGen[nIdx] !== currentGen) {
                    integrationMap[nIdx] = nextDist;
                    integrationGen[nIdx] = currentGen;
                    bfsQueue[queueTail++] = nIdx;
                }
            }
            // Left Neighbor
            if (curX - 1 >= 0) {
                const nIdx = currentIdx - 1;
                if (costMap[nIdx] !== 255 && integrationGen[nIdx] !== currentGen) {
                    integrationMap[nIdx] = nextDist;
                    integrationGen[nIdx] = currentGen;
                    bfsQueue[queueTail++] = nIdx;
                }
            }
            // Bottom Neighbor
            if (curZ + 1 < GRID_SIZE) {
                const nIdx = currentIdx + GRID_SIZE;
                if (costMap[nIdx] !== 255 && integrationGen[nIdx] !== currentGen) {
                    integrationMap[nIdx] = nextDist;
                    integrationGen[nIdx] = currentGen;
                    bfsQueue[queueTail++] = nIdx;
                }
            }
            // Top Neighbor
            if (curZ - 1 >= 0) {
                const nIdx = currentIdx - GRID_SIZE;
                if (costMap[nIdx] !== 255 && integrationGen[nIdx] !== currentGen) {
                    integrationMap[nIdx] = nextDist;
                    integrationGen[nIdx] = currentGen;
                    bfsQueue[queueTail++] = nIdx;
                }
            }
        }
    },

    /**
     * Steering lookup. Mutates the provided 'out' vector.
     */
    getFlowVector: (worldX: number, worldZ: number, out: THREE.Vector3) => {
        const idx = getIndex(worldX, worldZ);
        if (idx === -1) {
            out.set(0, 0, 0);
            return;
        }

        if (flowGen[idx] !== currentGen) {
            flowGen[idx] = currentGen;

            const x = idx % GRID_SIZE;
            const z = (idx / GRID_SIZE) | 0;

            let minVal = integrationGen[idx] === currentGen ? integrationMap[idx] : 65535;
            let targetX = 0;
            let targetZ = 0;

            for (let dz = -1; dz <= 1; dz++) {
                for (let dx = -1; dx <= 1; dx++) {
                    if (dx === 0 && dz === 0) continue;

                    const nx = x + dx;
                    const nz = z + dz;
                    if (nx < 0 || nx >= GRID_SIZE || nz < 0 || nz >= GRID_SIZE) continue;

                    const nIdx = nz * GRID_SIZE + nx;
                    const nVal = integrationGen[nIdx] === currentGen ? integrationMap[nIdx] : 65535;
                    if (nVal < minVal) {
                        minVal = nVal;
                        targetX = dx;
                        targetZ = dz;
                    }
                }
            }

            if (targetX !== 0 || targetZ !== 0) {
                if (targetX !== 0 && targetZ !== 0) {
                    flowX[idx] = targetX * 0.7071;
                    flowZ[idx] = targetZ * 0.7071;
                } else {
                    flowX[idx] = targetX;
                    flowZ[idx] = targetZ;
                }
            } else {
                flowX[idx] = 0;
                flowZ[idx] = 0;
            }
        }

        out.set(flowX[idx], 0, flowZ[idx]);
    }
};

function isCellBlocked(wx: number, wz: number, obs: Obstacle): boolean {
    const dx = wx - obs.position.x;
    const dz = wz - obs.position.z;
    const distSq = dx * dx + dz * dz;
    const r = obs.radius || 2.0;

    if (distSq > (r + 0.5) * (r + 0.5)) return false;

    if (obs.collider && obs.collider.type === ColliderType.BOX && obs.collider.size) {
        const hx = (obs.collider.size.x * 0.5) + 0.6;
        const hz = (obs.collider.size.z * 0.5) + 0.6;
        return Math.abs(dx) < hx && Math.abs(dz) < hz;
    }

    return true;
}
