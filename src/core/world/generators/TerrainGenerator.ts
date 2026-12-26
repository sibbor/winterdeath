import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createProceduralDiffuse } from '../../../utils/assets/procedural';
import { MATERIALS } from '../../../utils/assets/materials';
import { MaterialType } from '../../../content/environment';
import { SectorBuildContext } from '../../../game/session/SectorTypes';
import { GroundType } from '../../engine/EnvironmentalTypes';
import { GeneratorUtils } from './GeneratorUtils';
import { WinterEngine } from '../../engine/WinterEngine';
import { PhysicsGroup, ColliderType } from '../CollisionResolution';
import { WaterShape } from '../../../types/WaterTypes';

// --- PERFORMANCE SCRATCHPADS (Zero-GC) ---
const _matrix = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _euler = new THREE.Euler();
const _normal = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();

const COLORS = {
    SNOW: new THREE.Color(0xdce6f0),
    SNOW_SHADE: new THREE.Color(0x9fb2c7),
    ROCK_LIGHT: new THREE.Color(0x7c8696),
    ROCK_MID: new THREE.Color(0x586272),
    ROCK_DARK: new THREE.Color(0x3a4250),
};

export const TerrainGenerator = {
    /**
     * Creates the ground plane geometry and materials.
     */
    createGroundLayer: (type: GroundType, width: number, depth: number) => {
        let mat: THREE.Material;
        if (type === GroundType.GRAVEL) mat = MATERIALS.gravelCutout;
        else if (type === GroundType.DIRT) mat = MATERIALS.dirtCutout;
        else if (type === GroundType.SAND) mat = (MATERIALS as any).sandCutout || MATERIALS.dirtCutout;
        else mat = MATERIALS.snowCutout;

        // Ensure terrain material is fully initialized if textures were skipped during warmup
        const mMat = mat as THREE.MeshStandardMaterial;
        if (!mMat.map) {
            const procedural = createProceduralDiffuse();
            if (type === GroundType.GRAVEL) mMat.map = procedural.gravel;
            else if (type === GroundType.DIRT) mMat.map = procedural.dirt;
            else if (type === GroundType.SAND) mMat.map = procedural.sand;
            else mMat.map = procedural.snow;
        }

        const geo = new THREE.PlaneGeometry(width, depth);
        const repeatX = width / 10;
        const repeatY = depth / 10;
        const uvAttr = geo.attributes.uv;

        for (let i = 0; i < uvAttr.count; i++) {
            uvAttr.setXY(i, uvAttr.getX(i) * repeatX, uvAttr.getY(i) * repeatY);
        }

        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = 'GROUND';
        mesh.userData.materialId = type === GroundType.SNOW ? MaterialType.SNOW : (type === GroundType.GRAVEL ? MaterialType.GRAVEL : (type === GroundType.SAND ? MaterialType.SAND : MaterialType.DIRT));
        mesh.userData.physicsGroup = PhysicsGroup.GROUND;
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.y = -0.05;
        mesh.receiveShadow = true;

        // Zero-GC: Static plane
        GeneratorUtils.freeze(mesh);

        // Register with water system to enable cutouts
        const engine = WinterEngine.getInstance();
        if (engine && engine.systems.water) {
            engine.systems.water.registerGround(mesh);
        }

        return mesh;
    },

    /**
     * Creates a sloped lake bed geometry.
     */
    createLakeBed: (width: number, depth: number, floorDepth: number = 4.0, shape: WaterShape = WaterShape.RECT) => {
        const segmentsX = Math.max(16, Math.floor(width / 2));
        const segmentsY = Math.max(16, Math.floor(depth / 2));

        const geo = shape === WaterShape.CIRCLE
            ? new THREE.CircleGeometry(width / 2, segmentsX * 2)
            : new THREE.PlaneGeometry(width, depth, segmentsX, segmentsY);

        // Pre-configure gravel material
        const mat = (MATERIALS.gravel as THREE.MeshStandardMaterial).clone();
        mat.color.setHex(0x1a212e);
        mat.bumpScale = 0.8;

        const posAttr = geo.getAttribute('position');
        const rX = width / 2;
        const rZ = depth / 2;

        for (let i = 0; i < posAttr.count; i++) {
            const vx = posAttr.getX(i);
            const vz = posAttr.getY(i);

            let rawDist = 0;
            if (shape === WaterShape.CIRCLE) {
                rawDist = Math.sqrt((vx * vx) / (rX * rX) + (vz * vz) / (rZ * rZ));
            } else {
                rawDist = Math.max(Math.abs(vx) / rX, Math.abs(vz) / rZ);
            }

            const edgeDistMeters = (1.0 - rawDist) * Math.min(rX, rZ);
            let slopeDepth = floorDepth;
            const slopeWidth = 2.0;

            if (edgeDistMeters < slopeWidth) {
                const f = edgeDistMeters / slopeWidth;
                slopeDepth = floorDepth * (f * f * (3 - 2 * f));
            }

            posAttr.setZ(i, -slopeDepth + (Math.random() - 0.5) * 0.1);
        }

        posAttr.needsUpdate = true;
        geo.computeVertexNormals();

        const mesh = new THREE.Mesh(geo, mat);
        mesh.name = 'GROUND_LAKEBED';
        mesh.rotation.x = -Math.PI / 2;
        mesh.receiveShadow = true;
        mesh.userData.materialId = MaterialType.DIRT; // 
        mesh.userData.physicsGroup = PhysicsGroup.GROUND; // 

        GeneratorUtils.freeze(mesh);

        const repeatX = width / 8;
        const repeatY = depth / 8;
        const uvAttr = geo.attributes.uv;
        for (let i = 0; i < uvAttr.count; i++) {
            uvAttr.setXY(i, uvAttr.getX(i) * repeatX, uvAttr.getY(i) * repeatY);
        }

        return mesh;
    },

    createMountain: (ctx: SectorBuildContext, points: THREE.Vector3[], depth: number = 20, height: number = 15, caveConfig?: { position: THREE.Vector3, rotation?: number, cutoutLength?: number }) => {
        if (!points || points.length < 2) return;

        const curve = new THREE.CatmullRomCurve3(points);
        const length = curve.getLength();

        // Low-poly continuous faceted mountain ridge:
        // ~5.5m per lengthwise segment -> ~90% fewer triangles than stacked dodecahedra & crisp stylized silhouette!
        const stepLength = Math.max(4.5, Math.min(7.0, depth * 0.48));
        const steps = Math.max(4, Math.ceil(length / stepLength));

        const openingPos = new THREE.Vector3();
        const openingDir = new THREE.Vector3(0, 0, 1);
        const cutoutLength = caveConfig?.cutoutLength !== undefined ? caveConfig.cutoutLength : 40;

        if (caveConfig) {
            const opening = TerrainGenerator.createMountainOpening(depth / 1.5);
            opening.position.copy(caveConfig.position);
            openingPos.copy(caveConfig.position);

            if (caveConfig.rotation !== undefined) {
                opening.rotation.y = caveConfig.rotation;
                openingDir.set(Math.sin(caveConfig.rotation), 0, Math.cos(caveConfig.rotation)).normalize();
            }
            ctx.scene.add(opening);
        }

        const hash = (x: number) => {
            const n = Math.sin(x * 12.9898 + 78.233) * 43758.5453;
            return n - Math.floor(n);
        };

        const isInsideCaveCutout = (x: number, z: number, extraHalfWidth: number = 0): boolean => {
            if (!caveConfig) return false;
            const rx = x - openingPos.x;
            const rz = z - openingPos.z;
            const distAlong = rx * openingDir.x + rz * openingDir.z;
            const px = rx - openingDir.x * distAlong;
            const pz = rz - openingDir.z * distAlong;
            const distAcrossSq = px * px + pz * pz;
            const halfW = 7.2 + extraHalfWidth;
            return Math.abs(distAlong) <= cutoutLength && distAcrossSq <= halfW * halfW;
        };

        // 5-vertex cross-section profile per station:
        // [0] Front foot (offset 0, y=-0.8) -> [1] Front crag -> [2] Main alpine peak -> [3] Back crag -> [4] Back foot (offset depth, y=-0.8)
        const PROFILE_VERTS = 5;
        const stationCoords: Float32Array[] = new Array(steps + 1);
        const stationPts: THREE.Vector3[] = new Array(steps + 1);
        const stationInwards: THREE.Vector3[] = new Array(steps + 1);
        const stationActive: Uint8Array = new Uint8Array(steps + 1);

        const pt = new THREE.Vector3();
        const tangent = new THREE.Vector3();
        const inwardDir = new THREE.Vector3();

        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            curve.getPointAt(t, pt);
            curve.getTangentAt(t, tangent).normalize();
            inwardDir.set(tangent.z, 0, -tangent.x).normalize();

            stationPts[i] = pt.clone();
            stationInwards[i] = inwardDir.clone();

            const centerX = pt.x + inwardDir.x * (depth * 0.5);
            const centerZ = pt.z + inwardDir.z * (depth * 0.5);

            // Cutout check: skip stations whose front face or ridge center cuts across the cave tunnel
            if (isInsideCaveCutout(pt.x, pt.z, 0.5) || isInsideCaveCutout(centerX, centerZ, 0.0)) {
                stationActive[i] = 0;
                continue;
            }
            stationActive[i] = 1;

            // Organic tapering near the very start/end of open ridges
            const endFade = (i === 0 || i === steps) ? 0.55 : ((i === 1 || i === steps - 1) ? 0.85 : 1.0);
            const peakWave = 0.82 + 0.34 * Math.sin(i * 1.15 + 0.4) * 0.5 + 0.30 * hash(i * 3.1 + 1.0);
            const peakH = height * peakWave * endFade;

            const fCragH = peakH * (0.46 + 0.24 * hash(i * 5.7 + 2.0));
            const bCragH = peakH * (0.44 + 0.24 * hash(i * 7.3 + 3.0));

            // Slight natural jaggedness in cross-section offsets (clamped strictly inside [0, depth] so colliders match 1:1!)
            const fFootOff = -0.25 + hash(i * 2.3) * 0.5;
            const fCragOff = depth * (0.20 + (hash(i * 4.1) - 0.5) * 0.10);
            const peakOff = depth * (0.50 + (hash(i * 6.7) - 0.5) * 0.18);
            const bCragOff = depth * (0.80 + (hash(i * 8.9) - 0.5) * 0.10);
            const bFootOff = depth + (-0.25 + hash(i * 9.7) * 0.5);

            // Slight tangential jitter on upper ridge vertices for authentic faceted low-poly rock crags
            const peakTanJitter = (hash(i * 11.3) - 0.5) * stepLength * 0.35;
            const fTanJitter = (hash(i * 13.1) - 0.5) * stepLength * 0.25;
            const bTanJitter = (hash(i * 15.7) - 0.5) * stepLength * 0.25;

            const ring = new Float32Array(PROFILE_VERTS * 3);
            // 0: Front foot
            ring[0] = pt.x + inwardDir.x * fFootOff;
            ring[1] = -0.8;
            ring[2] = pt.z + inwardDir.z * fFootOff;
            // 1: Front crag shoulder
            ring[3] = pt.x + inwardDir.x * fCragOff + tangent.x * fTanJitter;
            ring[4] = fCragH;
            ring[5] = pt.z + inwardDir.z * fCragOff + tangent.z * fTanJitter;
            // 2: Main peak ridge
            ring[6] = pt.x + inwardDir.x * peakOff + tangent.x * peakTanJitter;
            ring[7] = peakH;
            ring[8] = pt.z + inwardDir.z * peakOff + tangent.z * peakTanJitter;
            // 3: Back crag shoulder
            ring[9] = pt.x + inwardDir.x * bCragOff + tangent.x * bTanJitter;
            ring[10] = bCragH;
            ring[11] = pt.z + inwardDir.z * bCragOff + tangent.z * bTanJitter;
            // 4: Back foot
            ring[12] = pt.x + inwardDir.x * bFootOff;
            ring[13] = -0.8;
            ring[14] = pt.z + inwardDir.z * bFootOff;

            stationCoords[i] = ring;
        }

        // Build non-indexed low-poly faceted triangle soup directly (Zero intermediate geometry clones!)
        const positions: number[] = [];
        const pushTri = (
            ax: number, ay: number, az: number,
            bx: number, by: number, bz: number,
            cx: number, cy: number, cz: number
        ) => {
            positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
        };

        const pushCap = (ring: Float32Array, flipWinding: boolean) => {
            // Fan triangles from bottom midpoint (avg of front & back feet) to seal ridge ends watertight
            const mx = (ring[0] + ring[12]) * 0.5;
            const my = -0.8;
            const mz = (ring[2] + ring[14]) * 0.5;
            for (let k = 0; k < PROFILE_VERTS - 1; k++) {
                const i0 = k * 3;
                const i1 = (k + 1) * 3;
                if (flipWinding) {
                    pushTri(mx, my, mz, ring[i1], ring[i1 + 1], ring[i1 + 2], ring[i0], ring[i0 + 1], ring[i0 + 2]);
                } else {
                    pushTri(mx, my, mz, ring[i0], ring[i0 + 1], ring[i0 + 2], ring[i1], ring[i1 + 1], ring[i1 + 2]);
                }
            }
        };

        // Helper to register automatic dual-side mountain collision barriers
        const streamer = ctx.engine?.systems?.worldStreamer;
        const registerBoxObstacle = (pos: THREE.Vector3, angleY: number, sizeX: number, sizeY: number, sizeZ: number) => {
            const quat = new THREE.Quaternion().setFromAxisAngle(_up, angleY);
            const obstacle: any = {
                position: pos,
                quaternion: quat,
                rotation: angleY,
                radius: Math.hypot(sizeX * 0.5, sizeZ * 0.5),
                physicsGroup: PhysicsGroup.WALL,
                materialId: MaterialType.STONE,
                collider: {
                    type: ColliderType.BOX,
                    size: new THREE.Vector3(sizeX, sizeY, sizeZ),
                    center: new THREE.Vector3(0, sizeY * 0.5, 0)
                }
            };
            ctx.obstacles.push(obstacle);
            if (streamer) streamer.registerObstacle(obstacle);
        };

        const collHeight = Math.max(12, height + 6);

        for (let i = 0; i < steps; i++) {
            const aActive = stationActive[i] === 1;
            const bActive = stationActive[i + 1] === 1;

            if (!aActive || !bActive) continue;

            const rA = stationCoords[i];
            const rB = stationCoords[i + 1];

            // Cap start of each continuous ridge section
            if (i === 0 || stationActive[i - 1] === 0) {
                pushCap(rA, true);
            }
            // Cap end of each continuous ridge section
            if (i + 1 === steps || stationActive[i + 2] === 0) {
                pushCap(rB, false);
            }

            // Connect cross-section rings A -> B with alternating low-poly diagonals
            for (let k = 0; k < PROFILE_VERTS - 1; k++) {
                const k0 = k * 3;
                const k1 = (k + 1) * 3;

                const ax0 = rA[k0], ay0 = rA[k0 + 1], az0 = rA[k0 + 2];
                const ax1 = rA[k1], ay1 = rA[k1 + 1], az1 = rA[k1 + 2];
                const bx0 = rB[k0], by0 = rB[k0 + 1], bz0 = rB[k0 + 2];
                const bx1 = rB[k1], by1 = rB[k1 + 1], bz1 = rB[k1 + 2];

                // Outward-facing winding: tangent = B - A, profile = k1 - k0 (inwardDir).
                // (B - A) x (k1 - k0) points UP (+Y) for outward/sky normals!
                if (((i + k) & 1) === 0) {
                    pushTri(ax0, ay0, az0, bx0, by0, bz0, bx1, by1, bz1);
                    pushTri(ax0, ay0, az0, bx1, by1, bz1, ax1, ay1, az1);
                } else {
                    pushTri(ax0, ay0, az0, bx0, by0, bz0, ax1, ay1, az1);
                    pushTri(bx0, by0, bz0, bx1, by1, bz1, ax1, ay1, az1);
                }
            }

            // --- AUTOMATIC DUAL-SIDE COLLISION BARRIER FOR THIS SEGMENT ---
            // Centered strictly at the mountain ridge center (pt + inwardDir * depth/2),
            // spanning FULL width (depth + 0.8m) so BOTH front & back cliff faces are impassable!
            const pA = stationPts[i];
            const pB = stationPts[i + 1];
            const segDx = pB.x - pA.x;
            const segDz = pB.z - pA.z;
            const segLen = Math.hypot(segDx, segDz);
            if (segLen > 0.05) {
                const segTx = segDx / segLen;
                const segTz = segDz / segLen;
                const segInX = segTz;
                const segInZ = -segTx;

                const midX = (pA.x + pB.x) * 0.5 + segInX * (depth * 0.5);
                const midZ = (pA.z + pB.z) * 0.5 + segInZ * (depth * 0.5);

                // Respect cave cutout so tunnel stays 100% open & walkable
                if (!isInsideCaveCutout(midX, midZ, depth * 0.35)) {
                    const angleY = Math.atan2(segTx, segTz);
                    // Local +X aligns with inwardDir (cross-section width = depth), Local +Z aligns with tangent (segment length)
                    registerBoxObstacle(
                        new THREE.Vector3(midX, 0, midZ),
                        angleY,
                        depth + 0.8,
                        collHeight,
                        segLen + 1.4
                    );
                }
            }
        }

        // Optional low-poly portal rocks framing a cave opening
        const extraGeos: THREE.BufferGeometry[] = [];
        if (caveConfig) {
            const dodecaBase = new THREE.DodecahedronGeometry(1, 0);
            const placePortalRock = (localPos: THREE.Vector3, scale: THREE.Vector3, localRot: THREE.Euler) => {
                _pos.copy(localPos);
                if (caveConfig.rotation) _pos.applyAxisAngle(_up, caveConfig.rotation);
                _pos.add(openingPos);
                _euler.set(localRot.x, localRot.y + (caveConfig.rotation || 0), localRot.z);
                const geo = dodecaBase.clone();
                _quat.setFromEuler(_euler);
                _matrix.compose(_pos, _quat, scale);
                geo.applyMatrix4(_matrix);
                extraGeos.push(geo.index ? geo.toNonIndexed() : geo);
            };

            placePortalRock(new THREE.Vector3(-10, 5, -2), new THREE.Vector3(6, 10, 8), new THREE.Euler(0.1, 0.4, -0.1));
            placePortalRock(new THREE.Vector3(10, 5, -2), new THREE.Vector3(6, 10, 8), new THREE.Euler(-0.1, -0.4, 0.1));
            placePortalRock(new THREE.Vector3(-6, 10, -3), new THREE.Vector3(6, 6, 8), new THREE.Euler(0.2, 0.2, -0.4));
            placePortalRock(new THREE.Vector3(6, 10, -3), new THREE.Vector3(6, 6, 8), new THREE.Euler(0.2, -0.2, 0.4));
            placePortalRock(new THREE.Vector3(0, 13, -3.5), new THREE.Vector3(10, 6, 8.5), new THREE.Euler(0.08, 0.05, 0));
            dodecaBase.dispose();
        }

        if (positions.length === 0 && extraGeos.length === 0) return;

        let mountainGeo = new THREE.BufferGeometry();
        if (positions.length > 0) {
            mountainGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        }

        if (extraGeos.length > 0) {
            if (positions.length > 0) {
                for (let g = 0; g < extraGeos.length; g++) {
                    if (extraGeos[g].getAttribute('uv')) extraGeos[g].deleteAttribute('uv');
                    if (extraGeos[g].getAttribute('normal')) extraGeos[g].deleteAttribute('normal');
                }
                const merged = BufferGeometryUtils.mergeGeometries([mountainGeo, ...extraGeos]);
                mountainGeo.dispose();
                for (let g = 0; g < extraGeos.length; g++) extraGeos[g].dispose();
                if (!merged) return;
                mountainGeo = merged;
            } else {
                const merged = BufferGeometryUtils.mergeGeometries(extraGeos);
                for (let g = 0; g < extraGeos.length; g++) extraGeos[g].dispose();
                if (!merged) return;
                mountainGeo = merged;
            }
        }

        mountainGeo.computeVertexNormals();

        // Crisp stylized low-poly alpine vertex colors (per-face flat-shaded granite + snow cap facets)
        const finalPosAttr = mountainGeo.getAttribute('position');
        const normalAttr = mountainGeo.getAttribute('normal');
        const count = finalPosAttr.count;
        const colors = new Float32Array(count * 3);

        for (let i = 0; i < count; i += 3) {
            const hAvg = (finalPosAttr.getY(i) + finalPosAttr.getY(i + 1) + finalPosAttr.getY(i + 2)) / 3;
            _normal.fromBufferAttribute(normalAttr, i);
            const upwardness = _normal.dot(_up);
            const sunDot = _normal.x * 0.45 + _normal.y * 0.55 + _normal.z * 0.7;

            let c: THREE.Color;
            const snowLine = height * 0.56;

            if ((upwardness > 0.52 && hAvg > snowLine * 0.55) || (upwardness > 0.30 && hAvg > snowLine)) {
                c = sunDot > 0.15 ? COLORS.SNOW : COLORS.SNOW_SHADE;
            } else if (sunDot > 0.25) {
                c = COLORS.ROCK_LIGHT;
            } else if (sunDot > -0.15) {
                c = COLORS.ROCK_MID;
            } else {
                c = COLORS.ROCK_DARK;
            }

            // Subtle deterministic per-facet tonal variation (keeps low-poly facets crisp & readable)
            const shade = 0.92 + 0.14 * hash(i * 0.37);
            const r = Math.min(1, c.r * shade);
            const g = Math.min(1, c.g * shade);
            const b = Math.min(1, c.b * shade);

            for (let j = 0; j < 3; j++) {
                const idx = (i + j) * 3;
                colors[idx] = r;
                colors[idx + 1] = g;
                colors[idx + 2] = b;
            }
        }

        mountainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

        const mountain = new THREE.Mesh(mountainGeo, MATERIALS.mountain);
        mountain.name = `Mountain`;
        mountain.castShadow = true;
        mountain.receiveShadow = true;
        mountain.userData.materialId = MaterialType.STONE;
        ctx.scene.add(mountain);
    },

    createMountainOpening: (tunnelDepth: number = 10) => {
        const caveOpeningGroup = new THREE.Group();

        const outW = 10, inW = 6.5, wallH = 6.5, peakH = 12, peakInH = 9, topW = 4, topInW = 2.5;

        const portalShape = new THREE.Shape();
        portalShape.moveTo(-outW, 0);
        portalShape.lineTo(-outW - 0.5, wallH);
        portalShape.lineTo(-topW, peakH + 0.5);
        portalShape.lineTo(topW, peakH);
        portalShape.lineTo(outW + 0.8, wallH);
        portalShape.lineTo(outW, 0);
        portalShape.lineTo(-outW, 0);

        const holePath = new THREE.Path();
        holePath.moveTo(inW, 0);
        holePath.lineTo(inW - 0.5, wallH - 0.5);
        holePath.lineTo(topInW, peakInH);
        holePath.lineTo(-topInW, peakInH - 0.5);
        holePath.lineTo(-inW + 0.5, wallH - 0.5);
        holePath.lineTo(-inW, 0);
        holePath.lineTo(inW, 0);
        portalShape.holes.push(holePath);

        const extrudeSettings = { depth: tunnelDepth, steps: 2, bevelEnabled: false };
        let portalGeoExtruded = new THREE.ExtrudeGeometry(portalShape, extrudeSettings);
        portalGeoExtruded.translate(0, 0, -tunnelDepth / 2);

        const portalGeo = portalGeoExtruded.index ? portalGeoExtruded.toNonIndexed() : portalGeoExtruded;

        const posAttr = portalGeo.getAttribute('position');
        for (let i = 0; i < posAttr.count; i++) {
            const x = posAttr.getX(i);
            const y = posAttr.getY(i);
            if (Math.abs(x) < outW - 1.0 && y < peakH - 1.0) {
                posAttr.setX(i, x + (Math.random() - 0.5) * 0.7);
                posAttr.setY(i, y + (Math.random() - 0.5) * 0.7);
            }
        }
        portalGeo.computeVertexNormals();

        const count = portalGeo.getAttribute('position').count;
        const colors = new Float32Array(count * 3);
        const normalAttr = portalGeo.getAttribute('normal');

        for (let i = 0; i < count; i += 3) {
            _normal.fromBufferAttribute(normalAttr, i);
            const isLight = (_normal.x * 0.5 + _normal.z * 0.8) > 0;
            const r = isLight ? COLORS.ROCK_LIGHT.r : COLORS.ROCK_DARK.r;
            const g = isLight ? COLORS.ROCK_LIGHT.g : COLORS.ROCK_DARK.g;
            const b = isLight ? COLORS.ROCK_LIGHT.b : COLORS.ROCK_DARK.b;

            for (let j = 0; j < 3; j++) {
                const idx = (i + j) * 3;
                colors[idx] = r; colors[idx + 1] = g; colors[idx + 2] = b;
            }
        }
        portalGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

        const portal = new THREE.Mesh(portalGeo, MATERIALS.mountain);
        portal.castShadow = true;
        portal.receiveShadow = true;
        caveOpeningGroup.add(portal);

        const logRadius = 0.5, postHeight = wallH - 0.5;
        const woodMat = MATERIALS.treeTrunkStatic;

        for (let z = -tunnelDepth / 2 + 1.5; z <= tunnelDepth / 2 - 1.5; z += 3.5) {
            const fz = z;
            const postL = new THREE.Mesh(new THREE.CylinderGeometry(logRadius, logRadius, postHeight, 6), woodMat);
            postL.position.set(-inW + 1.0, postHeight / 2, fz);
            postL.rotation.y = Math.random() * Math.PI;
            postL.rotation.z = (Math.random() - 0.5) * 0.05;
            postL.castShadow = true;
            caveOpeningGroup.add(postL);

            const postR = new THREE.Mesh(new THREE.CylinderGeometry(logRadius, logRadius, postHeight, 6), woodMat);
            postR.position.set(inW - 1.0, postHeight / 2, fz);
            postR.rotation.y = Math.random() * Math.PI;
            postR.rotation.z = (Math.random() - 0.5) * 0.05;
            postR.castShadow = true;
            caveOpeningGroup.add(postR);

            const beamLen = (inW - 1.0) * 2 + 1.5;
            const topBeam = new THREE.Mesh(new THREE.CylinderGeometry(logRadius, logRadius, beamLen, 6), woodMat);
            topBeam.position.set(0, postHeight + logRadius - 0.2, fz);
            topBeam.rotation.z = Math.PI / 2;
            topBeam.rotation.x = Math.random() * Math.PI;
            topBeam.castShadow = true;
            caveOpeningGroup.add(topBeam);

            const diagL = new THREE.Mesh(new THREE.CylinderGeometry(logRadius * 0.7, logRadius * 0.7, 2.5, 5), woodMat);
            diagL.position.set(-inW + 2.2, postHeight - 0.8, fz);
            diagL.rotation.z = -Math.PI / 4;
            diagL.castShadow = true;
            caveOpeningGroup.add(diagL);

            const diagR = new THREE.Mesh(new THREE.CylinderGeometry(logRadius * 0.7, logRadius * 0.7, 2.5, 5), woodMat);
            diagR.position.set(inW - 2.2, postHeight - 0.8, fz);
            diagR.rotation.z = Math.PI / 4;
            diagR.castShadow = true;
            caveOpeningGroup.add(diagR);
        }

        const plankLength = (inW - 1.2) * 2;
        for (let z = -tunnelDepth / 2 + 0.5; z <= tunnelDepth / 2 - 0.5; z += 1.2) {
            const plank = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, plankLength, 5), woodMat);
            plank.position.set(0, postHeight + logRadius * 2 - 0.2, z);
            plank.rotation.z = Math.PI / 2;
            plank.rotation.x = (Math.random() - 0.5) * 0.2;
            plank.castShadow = true;
            caveOpeningGroup.add(plank);
        }

        return caveOpeningGroup;
    },

    createMountainOpeningInConrete: () => {
        const caveOpeningGroup = new THREE.Group();

        const portalShape = new THREE.Shape();
        const outW = 8.5, inW = 6, wallH = 6, peakH = 10, peakInH = 8, topW = 4, topInW = 2.5;

        portalShape.moveTo(-outW, 0);
        portalShape.lineTo(-outW, wallH);
        portalShape.lineTo(-topW, peakH);
        portalShape.lineTo(topW, peakH);
        portalShape.lineTo(outW, wallH);
        portalShape.lineTo(outW, 0);
        portalShape.lineTo(-outW, 0);

        const holePath = new THREE.Path();
        holePath.moveTo(inW, 0);
        holePath.lineTo(inW, wallH - 0.5);
        holePath.lineTo(topInW, peakInH);
        holePath.lineTo(-topInW, peakInH);
        holePath.lineTo(-inW, wallH - 0.5);
        holePath.lineTo(-inW, 0);
        holePath.lineTo(inW, 0);
        portalShape.holes.push(holePath);

        const tunnelDepth = 8;
        const extrudeSettings = { depth: tunnelDepth, steps: 2, bevelEnabled: false };
        const portalGeoExtruded = new THREE.ExtrudeGeometry(portalShape, extrudeSettings);
        portalGeoExtruded.translate(0, 0, -tunnelDepth / 2);
        const portalGeo = portalGeoExtruded.index ? portalGeoExtruded.toNonIndexed() : portalGeoExtruded;

        if (!MATERIALS.concreteDoubleSided) {
            (MATERIALS as any).concreteDoubleSided = (MATERIALS.concrete as THREE.MeshStandardMaterial).clone();
            (MATERIALS as any).concreteDoubleSided.side = THREE.DoubleSide;
            (MATERIALS as any).concreteDoubleSided.flatShading = true;
        }

        const portal = new THREE.Mesh(portalGeo, (MATERIALS as any).concreteDoubleSided);
        portal.castShadow = true;
        portal.receiveShadow = true;
        caveOpeningGroup.add(portal);

        const ribMat = (MATERIALS as any).steel || (MATERIALS as any).concreteDoubleSided;

        const ribL = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, tunnelDepth + 1), ribMat);
        ribL.position.set(-topInW - 1.0, peakInH - 0.5, 0);
        ribL.rotation.z = 0.75;
        ribL.castShadow = true;
        caveOpeningGroup.add(ribL);

        const ribR = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, tunnelDepth + 1), ribMat);
        ribR.position.set(topInW + 1.0, peakInH - 0.5, 0);
        ribR.rotation.z = -0.75;
        ribR.castShadow = true;
        caveOpeningGroup.add(ribR);

        const ribTop = new THREE.Mesh(new THREE.BoxGeometry(topInW * 2 + 2, 1.2, tunnelDepth + 1), ribMat);
        ribTop.position.set(0, peakInH - 0.2, 0);
        ribTop.castShadow = true;
        caveOpeningGroup.add(ribTop);

        const threshold = new THREE.Mesh(new THREE.BoxGeometry(outW * 2 + 2, 0.5, tunnelDepth + 2), (MATERIALS as any).concreteDoubleSided);
        threshold.position.set(0, 0.25, 0);
        threshold.receiveShadow = true;
        caveOpeningGroup.add(threshold);

        return caveOpeningGroup;
    },
};
