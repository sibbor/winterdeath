import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SectorBuildContext, ChestType } from '../../game/session/SectorTypes';
import { MATERIALS, ModelFactory } from '../../utils/assets';
import { SectorBuilder } from '../../core/world/SectorBuilder';
import { ColliderType } from '@/src/core/world/CollisionResolution';
import { MaterialType } from '../environment';

export const generateCaveSystem = async (ctx: SectorBuildContext, innerCave: THREE.Group) => {
    const { scene } = ctx;

    interface Box { x: number; z: number; w: number; d: number; rotation?: number; }
    interface RoomData extends Box {
        id: number;
        type: string;
        zombies?: number;
        chests?: number;
        boss?: boolean;
        family?: boolean;
    }

    // Define Rooms
    const rooms: RoomData[] = [
        { id: 1, x: 89, z: -88, w: 32, d: 32, type: 'Lobby', zombies: 0 },
        { id: 2, x: 150, z: -150, w: 50, d: 20, type: 'Material', chests: 2 },
        { id: 3, x: 150, z: -200, w: 30, d: 30, type: 'Mess', zombies: 5 },
        { id: 4, x: 100, z: -200, w: 30, d: 30, type: 'Food', chests: 3 },
        { id: 5, x: 100, z: -125, w: 20, d: 20, type: 'Social1', zombies: 5 },
        { id: 6, x: 60, z: -125, w: 30, d: 30, type: 'Social2', zombies: 5 },
        { id: 7, x: 61, z: -193, w: 40, d: 50, type: 'Boss', boss: true, family: true },
        { id: 8, x: 25, z: -193, w: 20, d: 20, type: 'ShelterRoom' }
    ];

    // Define Explicit Corridors to Connect Rooms
    const corridors: Box[] = [
        // Lobby R1 <-> R5 Social1 Connector (Vertical)
        { x: 100, z: -110, w: 10, d: 14 },

        // R5 <-> R2 Connection (Diagonal) - Modified to be truly diagonal
        { x: 118, z: -138, w: 35, d: 12, rotation: -Math.PI / 4 },

        // R2 <-> R3 (Vertical)
        // R2 (150,-150) to R3 (150,-200)
        { x: 150, z: -175, w: 10, d: 30 },

        // R3 <-> R4 (Horizontal)
        // R3 (150,-200) to R4 (100,-200)
        { x: 125, z: -200, w: 30, d: 10 },

        // R5 <-> R6 (Horizontal)
        // R5 left 90. R6 right 75.
        { x: 82.5, z: -125, w: 20, d: 10 },

        // New R6 (North) <-> R4 (West)
        // R6 (60, -125) -> R4 (100, -200)
        { x: 60, z: -145, w: 10, d: 50 },    // North from R6
        { x: 75, z: -160, w: 30, d: 10 },    // East step
        { x: 85, z: -180, w: 10, d: 40 },    // South to R4 West side

        // New R4 (North) <-> R7 (East)
        // R4 (100, -200) -> R7 (61, -193)
        { x: 100, z: -182.5, w: 10, d: 15 }, // North from R4
        { x: 90, z: -175, w: 30, d: 10 },    // West step
        { x: 81, z: -184, w: 10, d: 20 },    // South to R7 East side
        // Shelter Room - Widened to 24 to fit the 22m door frame
        { x: 38, z: -193, w: 10, d: 24 }     // R8 <-> R7 (Connecting behind doors)
    ];

    // Floor generation
    const allSpaces: Box[] = [...rooms, ...corridors];
    let startTime = performance.now();
    const yieldIfBudgetExceeded = async () => {
        if (performance.now() - startTime > 12) {
            if (ctx.yield) await ctx.yield();
            startTime = performance.now();
        }
    };

    for (let i = 0; i < allSpaces.length; i++) {
        const s = allSpaces[i];
        const floorMat = MATERIALS.gravel.clone();
        floorMat.color.setHex(0x3a3c42); // Darker wet cavern stone floor
        floorMat.roughness = 0.72;
        floorMat.metalness = 0.12;
        floorMat.bumpScale = 0.85;
        if (floorMat.map) {
            floorMat.map = floorMat.map.clone();
            floorMat.map.wrapS = THREE.RepeatWrapping;
            floorMat.map.wrapT = THREE.RepeatWrapping;
            floorMat.map.repeat.set(s.w / 18, s.d / 18);
        }
        if (floorMat.bumpMap) {
            floorMat.bumpMap = floorMat.bumpMap.clone();
            floorMat.bumpMap.wrapS = THREE.RepeatWrapping;
            floorMat.bumpMap.wrapT = THREE.RepeatWrapping;
            floorMat.bumpMap.repeat.set(s.w / 18, s.d / 18);
        }

        const floor = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.d), floorMat);
        floor.rotation.x = -Math.PI / 2;
        if (s.rotation) floor.rotation.z = -s.rotation;

        floor.position.set(s.x, 0.06, s.z);
        floor.receiveShadow = true;
        innerCave.add(floor);
        await yieldIfBudgetExceeded();
    }

    // --- REFLECTIVE WATER PUDDLES (shallow 0.35m water bodies for ripples, reflections, splash FX & sound!) ---
    const puddleCoords: Array<[number, number, number]> = [
        [96, -84, 3.8],   // Lobby puddle near entrance
        [100, -110, 2.8], // Lobby <-> Social1 corridor
        [144, -150, 4.2], // Material room leak
        [125, -200, 3.2], // Mess <-> Food corridor
        [66, -186, 4.8],  // Boss arena shallow meltwater pool
    ];
    for (let i = 0; i < puddleCoords.length; i++) {
        const [px, pz, pr] = puddleCoords[i];
        SectorBuilder.addLake(ctx, px, pz, pr, 0.35);
    }

    // Helpers
    const getCorners = (b: any, padding: number = 0) => {
        const hw = (b.w || b.width) / 2 + padding;
        const hd = (b.d || b.depth) / 2 + padding;

        if (b.rotation) {
            const cos = Math.cos(b.rotation);
            const sin = Math.sin(b.rotation);
            // Local corners relative to center
            const localCorners = [
                { x: -hw, z: -hd },
                { x: hw, z: -hd },
                { x: hw, z: hd },
                { x: -hw, z: hd }
            ];
            // Rotate and Translate
            return localCorners.map(p => ({
                x: b.x + (p.x * cos - p.z * sin),
                z: b.z + (p.x * sin + p.z * cos)
            }));
        } else {
            return [
                { x: b.x - hw, z: b.z - hd },
                { x: b.x + hw, z: b.z - hd },
                { x: b.x + hw, z: b.z + hd },
                { x: b.x - hw, z: b.z + hd }
            ];
        };
    };

    const isPointInBox = (px: number, pz: number, b: any, padding: number = 0) => {
        const hw = (b.w || b.width) / 2 + padding;
        const hd = (b.d || b.depth) / 2 + padding;

        if (b.rotation) {
            // Transform point to box local space
            const dx = px - b.x;
            const dz = pz - b.z;
            const cos = Math.cos(-b.rotation);
            const sin = Math.sin(-b.rotation);
            const rx = dx * cos - dz * sin;
            const rz = dx * sin + dz * cos;
            return (rx >= -hw && rx <= hw && rz >= -hd && rz <= hd);
        }

        return (px >= b.x - hw && px <= b.x + hw && pz >= b.z - hd && pz <= b.z + hd);
    };

    // Lights
    const createRoomLight = (pos: THREE.Vector3) => {
        SectorBuilder.spawnCaveLamp(ctx, pos.x, 4.5, pos.z);
    };

    /*
    const decorateRoom = (room: any) => {
        const cx = room.x;
        const cy = 0;
        const cz = room.z;
        const w = room.w || room.width;
        const d = room.d || room.depth;

        // Only decorate non-bunker rooms heavily
        if (room.type === 'ShelterRoom') return;

        const numProps = Math.floor(Math.random() * 4) + 2;
        for (let i = 0; i < numProps; i++) {
            const wall = Math.floor(Math.random() * 4);
            let px = 0, pz = 0, rot = 0;
            const offset = 1.0;

            if (wall === 0) { px = cx - w / 2 + offset; pz = cz + (Math.random() - 0.5) * (d - 2); rot = Math.PI / 2; }
            else if (wall === 1) { px = cx + w / 2 - offset; pz = cz + (Math.random() - 0.5) * (d - 2); rot = -Math.PI / 2; }
            else if (wall === 2) { pz = cz - d / 2 + offset; px = cx + (Math.random() - 0.5) * (w - 2); rot = 0; }
            else { pz = cz + d / 2 - offset; px = cx + (Math.random() - 0.5) * (w - 2); rot = Math.PI; }

            const type = Math.random() > 0.5 ? 'shelf' : 'box';
            const prop = type === 'shelf' ? ObjectGenerator.createShelf() : ObjectGenerator.createBarrel();

            prop.position.set(px, cy, pz);
            prop.rotation.y = rot + (Math.random() - 0.5) * 0.2;
            innerCave.add(prop);

            // Simple collider for props
            SectorGenerator.addObstacle(ctx, {
                mesh: prop.children[0] as THREE.Mesh,
                collider: { type: ColliderType.BOX, size: new THREE.Vector3(1, 2, 1) }
            });
        }
    };
    */

    // --- WALL GENERATION (Optimized) ---
    const wallGeometries: THREE.BufferGeometry[] = [];
    const wallHeight = 5.5; // Low top-down friendly height so foreground walls never block the player!
    const wallThick = 4.0;

    // Helper to add UVs properly to a box geometry so textures tile based on world size
    const addWallGeometry = (width: number, height: number, depth: number, x: number, y: number, z: number, rotationY: number) => {
        const geo = new THREE.BoxGeometry(width, height, depth);

        // Transform UVs for tiling
        const uvAttribute = geo.attributes.uv;
        for (let i = 0; i < uvAttribute.count; i++) {
            const u = uvAttribute.getX(i);
            const v = uvAttribute.getY(i);

            if (width > depth) {
                uvAttribute.setXY(i, u * (width / 16), v * (height / 16));
            } else {
                uvAttribute.setXY(i, u * (depth / 16), v * (height / 16));
            }
        }

        // Bake transform into geometry
        geo.rotateY(rotationY);
        geo.translate(x, y, z);

        wallGeometries.push(geo);

        // Still need individual colliders for physics
        // Fix: Use a real Object3D so physics system can read matrixWorld
        const dummy = new THREE.Object3D();
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, rotationY, 0);
        dummy.updateMatrixWorld(); // Essential as it's not in the scene graph

        SectorBuilder.addObstacle(ctx, {
            mesh: dummy,
            collider: { type: ColliderType.BOX, size: new THREE.Vector3(width, height, depth) }
        });
    };

    const createWallSegment = (pA: THREE.Vector3, pB: THREE.Vector3) => {
        const vec = new THREE.Vector3().subVectors(pB, pA);
        const len = vec.length();
        if (len < 0.5) return;

        const mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
        const angle = Math.atan2(vec.z, vec.x);

        addWallGeometry(len, wallHeight, wallThick, mid.x, wallHeight / 2, mid.z, -angle);
    };

    for (const r of allSpaces) {
        const wallDist = 1.0;
        const corners = getCorners(r, wallDist);

        for (let i = 0; i < 4; i++) {
            const p1 = corners[i];
            const p2 = corners[(i + 1) % 4];

            let segmentStart = new THREE.Vector3();
            let isSegmentActive = false;

            const dist = Math.sqrt((p2.x - p1.x) ** 2 + (p2.z - p1.z) ** 2);
            const steps = Math.ceil(dist / 2.0); // Optimization: Reduced resolution from 0.5 to 2.0.

            for (let j = 0; j <= steps; j++) {
                const t = j / steps;
                const px = p1.x + (p2.x - p1.x) * t;
                const pz = p1.z + (p2.z - p1.z) * t;

                // Validity Check
                let isValid = true;

                // Entrance Gap - Widened to remove protruding walls at the new entrance (x = 105, z = -77, facing West)
                if (px > 103 && pz > -85 && pz < -69) isValid = false;

                // Bunker Door Gap (Manual punch-through on West wall)
                if (Math.abs(px - 41) < 2.0 && Math.abs(pz - (-193)) < 12.0) isValid = false;

                // Intersection Gap (Doorways)
                if (isValid) {
                    for (const other of allSpaces) {
                        if (other === r) continue;
                        if (isPointInBox(px, pz, other, -1.0)) {
                            isValid = false;
                            break;
                        }
                    }
                }

                if (isValid) {
                    // Start segment if needed
                    if (!isSegmentActive) {
                        segmentStart.set(px, 0, pz);
                        isSegmentActive = true;
                    }
                } else {
                    // Found a hole (Doorway/Gap)
                    if (isSegmentActive) {
                        createWallSegment(segmentStart, new THREE.Vector3(px, 0, pz)); // Original pz was correct, just using current point
                        isSegmentActive = false;
                    }
                }
            }
            // Finish last segment
            if (isSegmentActive) {
                createWallSegment(segmentStart, new THREE.Vector3(p2.x, 0, p2.z));
            }
            await yieldIfBudgetExceeded();
        }
    }

    // --- FINALIZE WALLS (Merge) + Organic rock outcrops along straight walls & corners ---
    if (wallGeometries.length > 0) {
        const mergedWallGeo = BufferGeometryUtils.mergeGeometries(wallGeometries);
        if (mergedWallGeo) {
            const mat = MATERIALS.stone.clone();
            mat.color.setHex(0x55585f);
            mat.roughness = 0.9;
            mat.bumpScale = 1.1;
            if (mat.map) {
                mat.map.wrapS = THREE.RepeatWrapping;
                mat.map.wrapT = THREE.RepeatWrapping;
            }
            if (mat.bumpMap) {
                mat.bumpMap.wrapS = THREE.RepeatWrapping;
                mat.bumpMap.wrapT = THREE.RepeatWrapping;
            }

            const wallMesh = new THREE.Mesh(mergedWallGeo, mat);
            wallMesh.castShadow = true;
            wallMesh.receiveShadow = true;
            wallMesh.name = 'Cave_Walls_Merged';
            innerCave.add(wallMesh);

            // Organic faceted granite rock buttresses tucked into room corners & along walls
            const rockOutcrops: THREE.BufferGeometry[] = [];
            let rSeed = 9001;
            const randR = () => { rSeed = (rSeed * 16807) % 2147483647; return (rSeed - 1) / 2147483646; };
            for (const r of rooms) {
                const hw = r.w * 0.5;
                const hd = r.d * 0.5;
                const cornerCoords: Array<[number, number]> = [
                    [r.x - hw + 0.6, r.z - hd + 0.6],
                    [r.x + hw - 0.6, r.z - hd + 0.6],
                    [r.x - hw + 0.6, r.z + hd - 0.6],
                    [r.x + hw - 0.6, r.z + hd - 0.6],
                ];
                for (let c = 0; c < cornerCoords.length; c++) {
                    const [cx, cz] = cornerCoords[c];
                    const rock = new THREE.DodecahedronGeometry(1.0, 0);
                    const sx = 1.6 + randR() * 2.0;
                    const sy = 2.6 + randR() * 2.4; // Matches wallHeight (5.5m) so camera always sees player clearly
                    const sz = 1.6 + randR() * 2.0;
                    rock.scale(sx, sy, sz);
                    rock.rotateY(randR() * Math.PI);
                    rock.translate(cx, sy * 0.45, cz);
                    rockOutcrops.push(rock);

                    // Solid sphere collider matching each corner rock buttress so player & enemies cannot walk through them
                    SectorBuilder.addObstacle(ctx, {
                        position: new THREE.Vector3(cx, 0, cz),
                        collider: { type: ColliderType.SPHERE, radius: Math.max(sx, sz) * 0.72 },
                        materialId: MaterialType.STONE
                    });
                }
            }
            if (rockOutcrops.length > 0) {
                const outcropMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(rockOutcrops), mat);
                outcropMesh.castShadow = true;
                outcropMesh.receiveShadow = true;
                innerCave.add(outcropMesh);
                for (let i = 0; i < rockOutcrops.length; i++) rockOutcrops[i].dispose();
            }

            // Solid pitch-black void floor beneath the entire cave footprint so outside snow/sky never shows through
            const voidFloor = new THREE.Mesh(
                new THREE.PlaneGeometry(500, 500),
                new THREE.MeshBasicMaterial({ color: 0x000000 })
            );
            voidFloor.rotation.x = -Math.PI / 2;
            voidFloor.position.set(95, 0.01, -155);
            voidFloor.name = 'Cave_Void_Backdrop';
            voidFloor.visible = false; // Enabled automatically by Sector1 when player enters the cave
            innerCave.add(voidFloor);
        }

        // Cleanup geometries
        for (let i = 0; i < wallGeometries.length; i++) {
            wallGeometries[i].dispose();
        }
    }

    // Extra corridor lamps so winding passages illuminate dramatically when generator turns on
    const corridorLamps: Array<[number, number]> = [
        [100, -110], [118, -138], [150, -175], [125, -200],
        [82.5, -125], [60, -145], [75, -160], [85, -180], [45, -193]
    ];
    for (let i = 0; i < corridorLamps.length; i++) {
        SectorBuilder.spawnCaveLamp(ctx, corridorLamps[i][0], 5.2, corridorLamps[i][1]);
    }

    if (ctx.yield) await ctx.yield();

    // --- ROOM PROPS & ATMOSPHERE (Merged per material for Zero-GC performance) ---
    const propSteel: THREE.BufferGeometry[] = [];
    const propWood: THREE.BufferGeometry[] = [];
    const propWhite: THREE.BufferGeometry[] = [];
    const propRed: THREE.BufferGeometry[] = [];
    const propLedGreen: THREE.BufferGeometry[] = [];
    const propLedAmber: THREE.BufferGeometry[] = [];

    const addShelfUnit = (sx: number, sz: number, rotY = 0) => {
        const g = new THREE.Matrix4().makeRotationY(rotY).setPosition(sx, 0, sz);
        for (const px of [-1.4, 1.4]) for (const pz of [-0.4, 0.4]) {
            const p = new THREE.BoxGeometry(0.12, 2.8, 0.12); p.translate(px, 1.4, pz); p.applyMatrix4(g); propSteel.push(p);
        }
        for (const py of [0.5, 1.3, 2.1, 2.75]) {
            const sh = new THREE.BoxGeometry(3.0, 0.08, 0.9); sh.translate(0, py, 0); sh.applyMatrix4(g); propSteel.push(sh);
        }
        // Supply crates resting on shelves
        const c1 = new THREE.BoxGeometry(0.75, 0.55, 0.65); c1.translate(-0.7, 0.82, 0); c1.applyMatrix4(g); propWood.push(c1);
        const c2 = new THREE.BoxGeometry(0.85, 0.6, 0.65); c2.translate(0.65, 1.64, 0); c2.applyMatrix4(g); propWood.push(c2);
        const c3 = new THREE.BoxGeometry(0.6, 0.45, 0.6); c3.translate(-0.4, 2.36, 0); c3.applyMatrix4(g); propRed.push(c3);
    };

    const addTableWithBenches = (tx: number, tz: number, rotY = 0) => {
        const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(tx, 0, tz);
        const top = new THREE.BoxGeometry(3.4, 0.12, 1.15); top.translate(0, 0.82, 0); top.applyMatrix4(m); propWood.push(top);
        for (const lx of [-1.45, 1.45]) {
            const leg = new THREE.BoxGeometry(0.12, 0.8, 0.95); leg.translate(lx, 0.4, 0); leg.applyMatrix4(m); propSteel.push(leg);
        }
        for (const bz of [-0.95, 0.95]) {
            const bench = new THREE.BoxGeometry(3.2, 0.1, 0.36); bench.translate(0, 0.48, bz); bench.applyMatrix4(m); propWood.push(bench);
        }
    };

    const addVintageRadioDesk = (rx: number, rz: number, rotY = 0) => {
        const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(rx, 0, rz);
        const desk = new THREE.BoxGeometry(2.6, 0.85, 1.1); desk.translate(0, 0.425, 0); desk.applyMatrix4(m); propWood.push(desk);
        const consoleBox = new THREE.BoxGeometry(2.1, 0.72, 0.62); consoleBox.translate(0, 1.2, -0.15); consoleBox.applyMatrix4(m); propSteel.push(consoleBox);
        const crt = new THREE.BoxGeometry(0.7, 0.48, 0.1); crt.translate(-0.5, 1.24, 0.18); crt.applyMatrix4(m); propLedGreen.push(crt);
        const ind1 = new THREE.BoxGeometry(0.14, 0.14, 0.08); ind1.translate(0.3, 1.32, 0.18); ind1.applyMatrix4(m); propLedAmber.push(ind1);
        const ind2 = new THREE.BoxGeometry(0.14, 0.14, 0.08); ind2.translate(0.55, 1.32, 0.18); ind2.applyMatrix4(m); propLedGreen.push(ind2);
        const ant = new THREE.CylinderGeometry(0.025, 0.04, 2.2, 6); ant.translate(0.82, 2.55, -0.2); ant.applyMatrix4(m); propSteel.push(ant);
    };

    const addMedicalCot = (mx: number, mz: number, rotY = 0) => {
        const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(mx, 0, mz);
        const frame = new THREE.BoxGeometry(2.1, 0.12, 0.92); frame.translate(0, 0.46, 0); frame.applyMatrix4(m); propSteel.push(frame);
        const sheet = new THREE.BoxGeometry(2.0, 0.16, 0.84); sheet.translate(0, 0.58, 0); sheet.applyMatrix4(m); propWhite.push(sheet);
        const blanket = new THREE.BoxGeometry(1.1, 0.19, 0.86); blanket.translate(0.4, 0.6, 0); blanket.applyMatrix4(m); propRed.push(blanket);
        const pillow = new THREE.BoxGeometry(0.36, 0.14, 0.55); pillow.translate(-0.75, 0.71, 0); pillow.applyMatrix4(m); propWhite.push(pillow);
    };

    // Room Specifics (Lights, Spawns, Decor)
    for (const r of rooms) {
        // Lights
        createRoomLight(new THREE.Vector3(r.x, 4.5, r.z));
        await yieldIfBudgetExceeded();

        if (r.type === 'Lobby') {
            addShelfUnit(r.x - 11, r.z + 10, Math.PI / 2);
            addTableWithBenches(r.x + 10, r.z + 8, 0);
        } else if (r.type === 'Material') {
            addShelfUnit(r.x - 14, r.z - 6, 0);
            addShelfUnit(r.x - 8, r.z - 6, 0);
            addShelfUnit(r.x + 8, r.z - 6, 0);
            addShelfUnit(r.x + 14, r.z - 6, 0);
            addTableWithBenches(r.x, r.z + 6, 0);
        } else if (r.type === 'Mess') {
            addTableWithBenches(r.x - 6, r.z - 5, 0);
            addTableWithBenches(r.x + 6, r.z - 5, 0);
            addTableWithBenches(r.x - 6, r.z + 5, 0);
            addTableWithBenches(r.x + 6, r.z + 5, 0);
        } else if (r.type === 'Food') {
            addShelfUnit(r.x - 9, r.z - 9, 0);
            addShelfUnit(r.x + 9, r.z - 9, 0);
            addShelfUnit(r.x - 9, r.z + 9, 0);
            addShelfUnit(r.x + 9, r.z + 9, 0);
        } else if (r.type === 'Social1') {
            addVintageRadioDesk(r.x, r.z - 6.5, 0);
            addTableWithBenches(r.x - 4, r.z + 4, Math.PI / 4);
        } else if (r.type === 'Social2') {
            addVintageRadioDesk(r.x - 8, r.z - 9, Math.PI / 6);
            addTableWithBenches(r.x + 6, r.z + 4, 0);
            addShelfUnit(r.x + 9, r.z - 10, 0);
        }

        if (r.type === 'ShelterRoom') {
            // Emergency medical triage, vintage radio station, shelves & benches inside Jordan's shelter!
            addMedicalCot(r.x - 6.5, r.z - 6.2, 0);
            addMedicalCot(r.x - 6.5, r.z - 3.6, 0);
            addMedicalCot(r.x - 6.5, r.z + 4.8, 0);
            addVintageRadioDesk(r.x + 1.5, r.z - 7.8, 0);
            addTableWithBenches(r.x + 3.0, r.z + 5.2, 0);
            addShelfUnit(r.x - 2.0, r.z + 8.0, 0);
            // Red cross first-aid cabinet mounted on west wall
            const cab = new THREE.BoxGeometry(0.45, 1.35, 1.35); cab.translate(r.x - 9.1, 2.2, r.z); propWhite.push(cab);
            const crossV = new THREE.BoxGeometry(0.08, 0.72, 0.22); crossV.translate(r.x - 8.85, 2.2, r.z); propRed.push(crossV);
            const crossH = new THREE.BoxGeometry(0.08, 0.22, 0.72); crossH.translate(r.x - 8.85, 2.2, r.z); propRed.push(crossH);
            // ========================================================
            // Logiskt varningsljus
            // ========================================================
            if (ctx.dynamicLights) {
                // Vi sätter positionen. Om 'innerCave' har en egen offset 
                // i världen behöver vi addera den, annars räcker r.x / r.z!
                const worldPos = new THREE.Vector3(r.x, 8, r.z);

                // Om innerCave faktiskt flyttas från origo (0,0,0) någonstans i koden:
                // worldPos.add(innerCave.position); 

                ctx.dynamicLights.push({
                    isLogicalLight: true,
                    position: worldPos,
                    color: 0xff0000,
                    intensity: 0,
                    distance: 25.0,
                    flickerRate: 0.8,
                    originalIntensity: 60.0,
                    isCaveLight: true,
                    flickerSpeed: 40.0,
                    flickerSpread: 45.0,
                    decay: 1.6
                } as any);
            }

            // Spawn Animated Humans
            const humansData = [
                { id: 'sh_1', name: 'Survivor 1', color: 0x5c4033, x: r.x - 3, z: r.z - 3, rot: Math.PI * 0.25 },
                { id: 'sh_2', name: 'Survivor 2', color: 0x4a3c31, x: r.x + 3, z: r.z + 2, rot: Math.PI * 1.1 },
                { id: 'sh_3', name: 'Survivor 3', color: 0x334455, x: r.x - 4, z: r.z + 4, rot: Math.PI * 0.75 },
                { id: 'sh_4', name: 'Survivor 4', color: 0x223322, x: r.x + 2, z: r.z - 4, rot: Math.PI * 1.6 }
            ];

            for (const h of humansData) {
                const dummyData = {
                    id: h.id,
                    name: h.name,
                    race: 'human',
                    gender: 'male',
                    color: { num: h.color },
                    scale: 0.9 + Math.random() * 0.2
                };
                const humanGroup = ModelFactory.createFamilyMember(dummyData);
                humanGroup.position.set(h.x, 0.06, h.z);
                humanGroup.rotation.y = h.rot;
                humanGroup.userData.isShelterHuman = true;

                // Remove gun mesh if present
                const gun = humanGroup.getObjectByName('gun');
                if (gun) {
                    gun.parent?.remove(gun);
                }

                innerCave.add(humanGroup);
            }
        } else {
            // Decorate normal rooms
            //decorateRoom(r);

            // Spawn dead humans in blood pools inside cave rooms
            if (r.type === 'Mess' || r.type === 'Social1' || r.type === 'Food') {
                const numCorpses = Math.floor(Math.random() * 2) + 1;
                for (let i = 0; i < numCorpses; i++) {
                    const cx = r.x + (Math.random() - 0.5) * (r.w - 8);
                    const cz = r.z + (Math.random() - 0.5) * (r.d - 8);
                    SectorBuilder.spawnDeadBody(ctx, cx, cz, 'HUMAN', Math.random() * Math.PI * 2, true);
                }
            }
        }

        // Chest spawns
        if (r.chests) {
            for (let i = 0; i < r.chests; i++) {
                await SectorBuilder.spawnChest(ctx, r.x + (Math.random() - 0.5) * (r.w - 6), r.z + (Math.random() - 0.5) * (r.d - 6), ChestType.STANDARD, Math.random() * Math.PI, undefined, 0.06);
                await yieldIfBudgetExceeded();
            }
        }
    }

    // Finalize merged room furnishings (6 draw calls total for the entire cave!)
    const finalizeProps = (geos: THREE.BufferGeometry[], mat: THREE.Material, cast = true) => {
        if (geos.length === 0) return;
        const merged = BufferGeometryUtils.mergeGeometries(geos);
        if (merged) {
            const m = new THREE.Mesh(merged, mat);
            m.castShadow = cast;
            m.receiveShadow = true;
            innerCave.add(m);
        }
        for (let i = 0; i < geos.length; i++) geos[i].dispose();
    };
    finalizeProps(propSteel, MATERIALS.steel || MATERIALS.blackMetal, true);
    finalizeProps(propWood, MATERIALS.camp_darkerWood || MATERIALS.wood, true);
    finalizeProps(propWhite, new THREE.MeshStandardMaterial({ color: 0xe6e6e0, roughness: 0.8 }), true);
    finalizeProps(propRed, new THREE.MeshStandardMaterial({ color: 0xaa2420, roughness: 0.7 }), true);
    finalizeProps(propLedGreen, new THREE.MeshBasicMaterial({ color: 0x33ff88 }), false);
    finalizeProps(propLedAmber, new THREE.MeshBasicMaterial({ color: 0xffaa22 }), false);

    // --- PART 3: THE SHELTER PORT ---
    // 1. Frame - Hollow construction to allow seeing through
    const frameGroup = new THREE.Group();
    frameGroup.name = 's1_shelter_port_frame';
    frameGroup.position.set(41, 8.5, -193); // Centered on the boss room West wall
    frameGroup.rotation.y = Math.PI / 2; // Rotate 90 deg to face East/West

    const frameMat = MATERIALS.concrete;
    // Top cap
    const topFrame = new THREE.Mesh(new THREE.BoxGeometry(22, 1, 4), frameMat);
    topFrame.position.y = 7.5;
    frameGroup.add(topFrame);
    // Left post
    const leftPost = new THREE.Mesh(new THREE.BoxGeometry(2, 16, 4), frameMat);
    leftPost.position.x = -10;
    frameGroup.add(leftPost);
    // Right post
    const rightPost = new THREE.Mesh(new THREE.BoxGeometry(2, 16, 4), frameMat);
    rightPost.position.x = 10;
    frameGroup.add(rightPost);
    const frameObstacle = {
        mesh: frameGroup,
        position: frameGroup.position,
        quaternion: frameGroup.quaternion,
        collider: { type: ColliderType.BOX, size: new THREE.Vector3(22, 17, 4) }
    };
    SectorBuilder.addObstacle(ctx, frameObstacle);
    (ctx as any).sectorState.doorObstacleFrame = frameObstacle;

    scene.add(frameGroup);

    const doorL = new THREE.Mesh(new THREE.BoxGeometry(10, 17, 1), MATERIALS.metalPanel);
    doorL.name = 's1_shelter_port_left';
    doorL.position.set(-5, -1, 0); // Relative to frame, positioned to close gap
    frameGroup.add(doorL);

    const doorR = new THREE.Mesh(new THREE.BoxGeometry(10, 17, 1), MATERIALS.metalPanel);
    doorR.name = 's1_shelter_port_right';
    doorR.position.set(5, -1, 0); // Relative to frame, positioned to close gap
    frameGroup.add(doorR);

    // Compute correct world matrix for parent group so we can extract exact world positions/rotations
    frameGroup.updateMatrix();
    frameGroup.updateMatrixWorld(true);

    const doorObstacleL = {
        mesh: doorL,
        position: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
        collider: { type: ColliderType.BOX, size: new THREE.Vector3(10, 17, 1) }
    };
    doorL.getWorldPosition(doorObstacleL.position);
    doorL.getWorldQuaternion(doorObstacleL.quaternion);
    SectorBuilder.addObstacle(ctx, doorObstacleL);
    (ctx as any).sectorState.doorObstacleL = doorObstacleL;

    const doorObstacleR = {
        mesh: doorR,
        position: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
        collider: { type: ColliderType.BOX, size: new THREE.Vector3(10, 17, 1) }
    };
    doorR.getWorldPosition(doorObstacleR.position);
    doorR.getWorldQuaternion(doorObstacleR.quaternion);
    SectorBuilder.addObstacle(ctx, doorObstacleR);
    (ctx as any).sectorState.doorObstacleR = doorObstacleR;

};