import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { SharedPreviewRenderer } from '../../../utils/ui/SharedPreviewRenderer';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PoiType } from '../../../content/pois';
import { PoiGenerator } from '../../../core/world/generators/PoiGenerator';
import { VehicleGenerator } from '../../../core/world/generators/VehicleGenerator';
import { MATERIALS } from '../../../utils/assets';
import { EffectType } from '../../../systems/EffectManager';

let _vaultDoorTexCache: THREE.CanvasTexture | null = null;
let _hazardStripeTexCache: THREE.CanvasTexture | null = null;

function getRustedVaultDoorTexture(): THREE.CanvasTexture | null {
    if (_vaultDoorTexCache) return _vaultDoorTexCache;
    if (typeof document === 'undefined') return null;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Base weathered Swedish military olive-slate steel
    ctx.fillStyle = '#3c4642';
    ctx.fillRect(0, 0, 256, 256);

    // Subtle vertical brush streaks
    for (let x = 0; x < 256; x += 2) {
        const shade = (Math.sin(x * 0.45) * 8) | 0;
        ctx.fillStyle = `rgba(${55 + shade},${62 + shade},${58 + shade},0.22)`;
        ctx.fillRect(x, 0, 2, 256);
    }

    // Deterministic pseudo-random for flaking paint & rust patches
    let seed = 1337;
    const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return (seed - 1) / 2147483646;
    };

    // Peeling pale-green paint flakes exposing dark raw steel underneath
    for (let i = 0; i < 65; i++) {
        const px = rand() * 256;
        const py = rand() * 256;
        const rw = 8 + rand() * 26;
        const rh = 6 + rand() * 20;
        ctx.fillStyle = rand() > 0.45 ? 'rgba(32, 34, 36, 0.72)' : 'rgba(92, 104, 96, 0.42)';
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + rw * 0.7, py - rh * 0.2);
        ctx.lineTo(px + rw, py + rh * 0.5);
        ctx.lineTo(px + rw * 0.4, py + rh);
        ctx.lineTo(px - rw * 0.2, py + rh * 0.6);
        ctx.closePath();
        ctx.fill();
    }

    // Deep orange-brown rust blooms concentrated along bottom and outer edges
    for (let i = 0; i < 95; i++) {
        const edgeBias = rand() < 0.65;
        const px = edgeBias ? (rand() < 0.5 ? rand() * 52 : 204 + rand() * 52) : rand() * 256;
        const py = edgeBias ? rand() * 256 : (rand() < 0.6 ? 150 + rand() * 106 : rand() * 150);
        const rad = 4 + rand() * 20;
        const grad = ctx.createRadialGradient(px, py, 0, px, py, rad);
        grad.addColorStop(0, rand() > 0.4 ? 'rgba(116, 48, 22, 0.85)' : 'rgba(156, 74, 28, 0.72)');
        grad.addColorStop(0.6, 'rgba(84, 36, 18, 0.45)');
        grad.addColorStop(1, 'rgba(60, 26, 14, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();
    }

    // Dripping rust streaks from top rivets
    for (let i = 0; i < 28; i++) {
        const sx = 10 + rand() * 236;
        const sy = rand() * 90;
        const sl = 25 + rand() * 85;
        const g = ctx.createLinearGradient(sx, sy, sx, sy + sl);
        g.addColorStop(0, 'rgba(120, 48, 20, 0.65)');
        g.addColorStop(1, 'rgba(80, 32, 16, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(sx, sy, 2 + rand() * 3, sl);
    }

    // Fine metallic edge wear border
    ctx.strokeStyle = 'rgba(20, 18, 16, 0.85)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 250, 250);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    _vaultDoorTexCache = tex;
    return tex;
}

function getHazardStripeTexture(): THREE.CanvasTexture | null {
    if (_hazardStripeTexCache) return _hazardStripeTexCache;
    if (typeof document === 'undefined') return null;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#c89b1e';
    ctx.fillRect(0, 0, 256, 32);
    ctx.fillStyle = '#181818';
    for (let x = -32; x < 288; x += 32) {
        ctx.beginPath();
        ctx.moveTo(x, 32);
        ctx.lineTo(x + 16, 32);
        ctx.lineTo(x + 32, 0);
        ctx.lineTo(x + 16, 0);
        ctx.closePath();
        ctx.fill();
    }
    // Slight grime overlay
    ctx.fillStyle = 'rgba(42, 28, 18, 0.25)';
    ctx.fillRect(0, 0, 256, 32);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    _hazardStripeTexCache = tex;
    return tex;
}

interface PoiPreviewProps {
    poiType: PoiType;
    isLocked?: boolean;
    autoReady?: boolean;
}

const SILHOUETTE_MAT = new THREE.MeshStandardMaterial({
    color: 0x0a0d12,
    roughness: 0.9,
    metalness: 0.15,
    emissive: 0x05070a,
    emissiveIntensity: 0.4,
    userData: { isSharedAsset: true }
});

function disposeNode(node: THREE.Object3D) {
    if (!(node instanceof THREE.Mesh)) return;
    if (node.geometry && !node.geometry.userData?.isSharedAsset) {
        node.geometry.dispose();
    }
    if (node.material) {
        if (Array.isArray(node.material)) {
            for (let i = 0; i < node.material.length; i++) {
                const m = node.material[i];
                if (m && !m.userData?.isSharedAsset) m.dispose();
            }
        } else if (!node.material.userData?.isSharedAsset) {
            node.material.dispose();
        }
    }
}

/**
 * Builds mini-dioramas for area-based POIs (Train Yard, Cave Entrance, Mountain Vault, Scrapyard)
 * and direct architectural models for building/landmark POIs.
 */
export function buildCaveEntranceModel(openInterior = false): THREE.Group {
            const g = new THREE.Group();

            // 1. Sculpted dark granite cliff mouth wrapping around the mine/cave portal
            const rockGeos: THREE.BufferGeometry[] = [];
            const rockSpecs: Array<[number, number, number, number, number, number, number]> = [
                [-5.2, 3.3, -0.6, 3.4, 4.0, 3.6, 0.3],
                [5.2, 3.4, -0.5, 3.5, 4.1, 3.4, -0.25],
                [0, 6.8, -1.2, 6.2, 2.5, 3.8, 0.12],
                [-3.2, 6.2, -1.0, 3.2, 2.4, 3.2, -0.4],
                [3.4, 6.3, -1.1, 3.0, 2.3, 3.4, 0.35],
                [-6.8, 1.4, 1.2, 2.2, 1.7, 2.2, 0.5],
                [6.7, 1.5, 1.1, 2.1, 1.8, 2.0, -0.45],
                [0, 3.5, -3.4, 7.2, 4.8, 2.0, 0.05],
                // Scattered fallen rubble stones near entrance
                [-3.6, 0.45, 2.4, 0.75, 0.55, 0.65, 0.8],
                [3.8, 0.38, 2.2, 0.65, 0.45, 0.55, -0.7],
                [2.8, 0.3, 2.8, 0.45, 0.32, 0.4, 0.3],
            ];
            for (let i = 0; i < rockSpecs.length; i++) {
                const [rx, ry, rz, sx, sy, sz, rotY] = rockSpecs[i];
                if (openInterior && i === 7) continue; // Keep doorway passable in live Sector 1!
                const rg = new THREE.DodecahedronGeometry(1.0, 0);
                rg.scale(sx, sy, sz);
                rg.rotateY(rotY);
                rg.translate(rx, ry, rz);
                rockGeos.push(rg);
            }
            const rockMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(rockGeos), MATERIALS.stone);
            rockMesh.castShadow = true;
            rockMesh.receiveShadow = true;
            g.add(rockMesh);

            // 2. Heavy dark timber tunnel shoring beams along both sides & ceiling (3 receding frames)
            const timberGeos: THREE.BufferGeometry[] = [];
            const frameZs = [1.45, -0.15, -1.65];
            for (let f = 0; f < frameZs.length; f++) {
                const fz = frameZs[f];
                // Left & right thick vertical support posts
                const postL = new THREE.BoxGeometry(0.58, 5.1, 0.58);
                postL.rotateZ(-0.04); // slight inward mining lean
                postL.translate(-2.75, 2.55, fz);
                timberGeos.push(postL);

                const postR = new THREE.BoxGeometry(0.58, 5.1, 0.58);
                postR.rotateZ(0.04);
                postR.translate(2.75, 2.55, fz);
                timberGeos.push(postR);

                // Heavy overhead crossbeam
                const lintel = new THREE.BoxGeometry(6.4, 0.62, 0.62);
                lintel.translate(0, 5.1, fz);
                timberGeos.push(lintel);

                // Diagonal corner knee-braces supporting the roof beam
                const braceL = new THREE.BoxGeometry(1.45, 0.34, 0.38);
                braceL.rotateZ(Math.PI / 4);
                braceL.translate(-2.15, 4.45, fz);
                timberGeos.push(braceL);

                const braceR = new THREE.BoxGeometry(1.45, 0.34, 0.38);
                braceR.rotateZ(-Math.PI / 4);
                braceR.translate(2.15, 4.45, fz);
                timberGeos.push(braceR);
            }
            // Longitudinal side stringers & ceiling planks connecting the timber frames
            for (const sx of [-2.85, 2.85]) {
                for (const sy of [1.4, 3.2, 4.5]) {
                    const str = new THREE.BoxGeometry(0.18, 0.36, 3.6);
                    str.translate(sx, sy, -0.1);
                    timberGeos.push(str);
                }
            }
            for (const px of [-2.0, -1.0, 0.0, 1.0, 2.0]) {
                const plank = new THREE.BoxGeometry(0.75, 0.16, 3.6);
                plank.translate(px, 5.42, -0.1);
                timberGeos.push(plank);
            }
            // Wooden rail sleepers leading out of the cave
            for (let s = 0; s < 5; s++) {
                const sleeper = new THREE.BoxGeometry(2.6, 0.12, 0.28);
                sleeper.translate(0, 0.08, -1.2 + s * 1.1);
                timberGeos.push(sleeper);
            }

            const timberMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(timberGeos), MATERIALS.camp_darkerWood || MATERIALS.wood);
            timberMesh.castShadow = true;
            timberMesh.receiveShadow = true;
            g.add(timberMesh);

            // 3. Iron corner brackets, lantern hook & narrow minecart rails
            const ironGeos: THREE.BufferGeometry[] = [];
            for (const rx of [-0.85, 0.85]) {
                const rail = new THREE.BoxGeometry(0.14, 0.18, 5.6);
                rail.translate(rx, 0.2, 1.0);
                ironGeos.push(rail);
            }
            // Brackets gripping front timber corners
            for (const bx of [-2.55, 2.55]) {
                const br = new THREE.BoxGeometry(0.72, 0.72, 0.66);
                br.translate(bx, 5.05, 1.45);
                ironGeos.push(br);
            }
            // Hanging lantern chain on front right post
            const chain = new THREE.CylinderGeometry(0.03, 0.03, 0.75, 5);
            chain.translate(2.15, 4.45, 1.65);
            ironGeos.push(chain);

            const ironMat = new THREE.MeshStandardMaterial({ color: 0x262423, roughness: 0.65, metalness: 0.78 });
            g.add(new THREE.Mesh(BufferGeometryUtils.mergeGeometries(ironGeos), ironMat));

            // 4. Pitch-dark cave interior void (preview only — live gameplay stays open to walk through!)
            if (!openInterior) {
                const voidBack = new THREE.Mesh(
                    new THREE.BoxGeometry(5.2, 4.95, 1.2),
                    new THREE.MeshBasicMaterial({ color: 0x040507 })
                );
                voidBack.position.set(0, 2.48, -1.8);
                g.add(voidBack);
            }

            // 5. Gravel floor apron leading out from the tunnel mouth
            const apron = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.2, 5.5), MATERIALS.gravel);
            apron.position.set(0, -0.02, 1.2);
            apron.receiveShadow = true;
            g.add(apron);

            // 6. Warm flickering mining lantern hanging at the entrance
            const lanternMat = new THREE.MeshStandardMaterial({
                color: 0xffbb55,
                emissive: 0xff8811,
                emissiveIntensity: 3.2,
                roughness: 0.3
            });
            const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.44, 0.32), lanternMat);
            lantern.position.set(2.15, 3.92, 1.65);
            g.add(lantern);

            const lanternLight = new THREE.PointLight(0xff9933, 18, 18, 1.4);
            lanternLight.position.set(1.8, 3.8, 2.2);
            g.add(lanternLight);

            g.userData.pulsingBeaconMat = lanternMat;
            g.userData.pulsingBeaconLight = lanternLight;
            return g;
}

export function buildMountainVaultModel(liveCaveMode: boolean = false): THREE.Group {
    const g = new THREE.Group();

    // 1. Multi-faceted low-poly granite cliff formation (preview only — live cave has its own rock walls)
    if (!liveCaveMode) {
        const rockGeos: THREE.BufferGeometry[] = [];
        const rockSpecs: Array<[number, number, number, number, number, number, number]> = [
            [0, 5.2, -3.4, 8.8, 6.2, 4.6, 0.2],
            [-6.8, 3.6, -1.6, 4.6, 4.8, 4.2, -0.35],
            [6.8, 3.8, -1.4, 4.8, 5.0, 4.0, 0.4],
            [-3.8, 7.2, -2.8, 4.8, 3.4, 3.6, 0.15],
            [4.0, 7.0, -3.0, 4.6, 3.2, 3.8, -0.25],
            [-8.8, 1.8, 0.6, 2.8, 2.4, 2.6, 0.5],
            [8.8, 1.9, 0.4, 2.6, 2.5, 2.8, -0.4],
        ];
        for (let i = 0; i < rockSpecs.length; i++) {
            const [rx, ry, rz, sx, sy, sz, rotY] = rockSpecs[i];
            const rg = new THREE.DodecahedronGeometry(1.0, 0);
            rg.scale(sx, sy, sz);
            rg.rotateY(rotY);
            rg.translate(rx, ry, rz);
            rockGeos.push(rg);
        }
        const rockMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(rockGeos), MATERIALS.stone);
        rockMesh.castShadow = true;
        rockMesh.receiveShadow = true;
        g.add(rockMesh);
    }

    // 2. Heavy reinforced concrete bunker portal with angled blast wings & threshold
    const concreteGeos: THREE.BufferGeometry[] = [];
    const lintel = new THREE.BoxGeometry(8.6, 1.5, 2.6);
    lintel.translate(0, 6.1, 0.9);
    concreteGeos.push(lintel);

    const wingL = new THREE.BoxGeometry(1.8, 6.8, 3.4);
    wingL.rotateY(0.18);
    wingL.translate(-4.1, 3.4, 1.15);
    concreteGeos.push(wingL);

    const wingR = new THREE.BoxGeometry(1.8, 6.8, 3.4);
    wingR.rotateY(-0.18);
    wingR.translate(4.1, 3.4, 1.15);
    concreteGeos.push(wingR);

    const apron = new THREE.BoxGeometry(10.8, 0.35, 3.6);
    apron.translate(0, 0.17, 2.0);
    concreteGeos.push(apron);

    if (!liveCaveMode) {
        const backing = new THREE.BoxGeometry(7.2, 5.8, 1.6);
        backing.translate(0, 2.9, 0.1);
        concreteGeos.push(backing);
    }

    const concreteMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(concreteGeos), MATERIALS.concrete);
    concreteMesh.castShadow = true;
    concreteMesh.receiveShadow = true;
    g.add(concreteMesh);

    // 3. Yellow/black hazard warning stripe bar across the lower lintel
    const hazardTex = getHazardStripeTexture();
    const hazardMat = new THREE.MeshStandardMaterial({
        map: hazardTex || undefined,
        color: hazardTex ? 0xffffff : 0xc89b1e,
        roughness: 0.72,
        metalness: 0.15
    });
    const hazardBar = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.42, 0.12), hazardMat);
    hazardBar.position.set(0, 5.45, 2.22);
    g.add(hazardBar);

    // 4. Two clearly separated heavy steel blast doors with rusted & flaking paint texture + attached hardware
    const doorTex = getRustedVaultDoorTexture();
    const doorMat = new THREE.MeshStandardMaterial({
        map: doorTex || undefined,
        bumpMap: doorTex || undefined,
        bumpScale: 0.08,
        color: doorTex ? 0xffffff : 0x3c4642,
        roughness: 0.78,
        metalness: 0.58
    });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x22201f, roughness: 0.65, metalness: 0.78 });

    const doorW = 3.05;
    const doorH = 4.95;
    const doorGap = 0.22;
    const boltRadius = 0.085;
    const halfW = doorW * 0.5 - 0.18;
    const doorCenterY = 0.35 + doorH * 0.5;
    const yBotLocal = -doorH * 0.5 + 0.2;
    const yTopLocal = doorH * 0.5 - 0.18;

    const buildDoorLeaf = (isLeft: boolean) => {
        const leafGroup = new THREE.Group();
        const closedX = isLeft ? -(doorW * 0.5 + doorGap * 0.5) : (doorW * 0.5 + doorGap * 0.5);
        leafGroup.name = isLeft ? 's1_shelter_port_left' : 's1_shelter_port_right';
        leafGroup.position.set(closedX, doorCenterY, 1.15);
        leafGroup.userData.closedX = closedX;
        leafGroup.userData.openSlide = 3.3;

        const panel = new THREE.Mesh(new THREE.BoxGeometry(doorW, doorH, 0.38), doorMat);
        panel.castShadow = true;
        panel.receiveShadow = true;
        leafGroup.add(panel);

        const leafIronGeos: THREE.BufferGeometry[] = [];
        // Top & bottom bolt rows
        for (let b = 0; b < 5; b++) {
            const bx = -halfW + (b / 4) * (halfW * 2);
            const bTop = new THREE.CylinderGeometry(boltRadius, boltRadius, 0.12, 6);
            bTop.rotateX(Math.PI / 2);
            bTop.translate(bx, yTopLocal, 0.23);
            leafIronGeos.push(bTop);
            const bBot = new THREE.CylinderGeometry(boltRadius, boltRadius, 0.12, 6);
            bBot.rotateX(Math.PI / 2);
            bBot.translate(bx, yBotLocal, 0.23);
            leafIronGeos.push(bBot);
        }
        // Vertical bolt columns along left & right edges
        for (let b = 1; b < 5; b++) {
            const by = yBotLocal + (b / 5) * (yTopLocal - yBotLocal);
            const bL = new THREE.CylinderGeometry(boltRadius, boltRadius, 0.12, 6);
            bL.rotateX(Math.PI / 2);
            bL.translate(-halfW, by, 0.23);
            leafIronGeos.push(bL);
            const bR = new THREE.CylinderGeometry(boltRadius, boltRadius, 0.12, 6);
            bR.rotateX(Math.PI / 2);
            bR.translate(halfW, by, 0.23);
            leafIronGeos.push(bR);
        }
        // Heavy exterior hinge blocks on outer edge
        const hingeX = isLeft ? (-doorW * 0.5 + 0.08) : (doorW * 0.5 - 0.08);
        for (const hy of [-1.42, 0.03, 1.48]) {
            const hBlock = new THREE.BoxGeometry(0.32, 0.45, 0.24);
            hBlock.translate(hingeX, hy, 0.23);
            leafIronGeos.push(hBlock);
        }
        // Heavy locking wheel near the center seam
        const wheelX = isLeft ? (doorW * 0.5 - 0.68) : -(doorW * 0.5 - 0.68);
        const wheelY = 2.55 - doorCenterY;
        const wheelRing = new THREE.TorusGeometry(0.36, 0.055, 6, 12);
        wheelRing.translate(wheelX, wheelY, 0.31);
        leafIronGeos.push(wheelRing);
        const hub = new THREE.CylinderGeometry(0.11, 0.11, 0.2, 8);
        hub.rotateX(Math.PI / 2);
        hub.translate(wheelX, wheelY, 0.27);
        leafIronGeos.push(hub);
        for (let sp = 0; sp < 4; sp++) {
            const spoke = new THREE.BoxGeometry(0.05, 0.72, 0.04);
            spoke.rotateZ((sp * Math.PI) / 4);
            spoke.translate(wheelX, wheelY, 0.31);
            leafIronGeos.push(spoke);
        }

        const leafIron = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(leafIronGeos), ironMat);
        leafIron.castShadow = true;
        leafGroup.add(leafIron);
        return leafGroup;
    };

    g.add(buildDoorLeaf(true));
    g.add(buildDoorLeaf(false));

    if (!liveCaveMode) {
        const seamMat = new THREE.MeshBasicMaterial({ color: 0x050607 });
        const seam = new THREE.Mesh(new THREE.BoxGeometry(doorGap + 0.16, doorH + 0.08, 0.2), seamMat);
        seam.position.set(0, doorCenterY, 1.02);
        g.add(seam);
    }

    // 5. Frame ironwork: overhead ventilation louver grille & protective beacon cage
    const frameIronGeos: THREE.BufferGeometry[] = [];
    const ventFrame = new THREE.BoxGeometry(2.6, 0.72, 0.18);
    ventFrame.translate(0, 6.28, 2.22);
    frameIronGeos.push(ventFrame);
    for (let s = 0; s < 4; s++) {
        const slat = new THREE.BoxGeometry(2.3, 0.07, 0.24);
        slat.translate(0, 6.02 + s * 0.17, 2.25);
        frameIronGeos.push(slat);
    }
    const cageRing = new THREE.TorusGeometry(0.42, 0.04, 6, 10);
    cageRing.rotateX(Math.PI / 2);
    cageRing.translate(0, 7.12, 2.0);
    frameIronGeos.push(cageRing);

    const frameIronMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(frameIronGeos), ironMat);
    frameIronMesh.castShadow = true;
    g.add(frameIronMesh);

    // 6. Pulsing red warning beacon above the vault portal + red glow light
    const beaconMat = new THREE.MeshStandardMaterial({
        color: 0xff2211,
        emissive: 0xff1100,
        emissiveIntensity: 3.5,
        roughness: 0.25,
        metalness: 0.1
    });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 10), beaconMat);
    beacon.position.set(0, 7.15, 2.0);
    beacon.name = 'vaultWarningBeacon';
    g.add(beacon);

    const beaconGlow = new THREE.PointLight(0xff2200, 18, 24, 1.4);
    beaconGlow.position.set(0, 7.0, 3.0);
    g.add(beaconGlow);

    g.userData.pulsingBeaconMat = beaconMat;
    g.userData.pulsingBeaconLight = beaconGlow;
    return g;
}

export function buildPoiPreviewModel(poiType: PoiType): THREE.Object3D {
    switch (poiType) {
        case PoiType.SMU:
            return PoiGenerator.createSmu();
        case PoiType.CHURCH:
            return PoiGenerator.createChurch();
        case PoiType.CAFE:
            return PoiGenerator.createCafe();
        case PoiType.PIZZERIA:
            return PoiGenerator.createPizzeria();
        case PoiType.GROCERY_STORE:
            return PoiGenerator.createGroceryStore();
        case PoiType.GYM:
            return PoiGenerator.createGym();
        case PoiType.CAMPFIRE: {
            const g = PoiGenerator.createCampfire(2.0);
            // Live animated flame tongues, ember light & rising smoke puffs for standalone previews (Adventure Log & Model Viewer)
            const flameGroup = new THREE.Group();
            const flameMatOuter = new THREE.MeshBasicMaterial({ color: 0xff5500, transparent: true, opacity: 0.85 });
            const flameMatInner = new THREE.MeshBasicMaterial({ color: 0xffdd33, transparent: true, opacity: 0.92 });
            const flames: THREE.Mesh[] = [];
            for (let i = 0; i < 6; i++) {
                const isInner = i % 2 === 1;
                const ang = (i / 6) * Math.PI * 2;
                const r = isInner ? 0.14 : 0.34;
                const h = isInner ? 0.85 : 1.15;
                const cone = new THREE.Mesh(
                    new THREE.ConeGeometry(isInner ? 0.18 : 0.28, h, 5),
                    isInner ? flameMatInner : flameMatOuter
                );
                cone.position.set(Math.cos(ang) * r, 0.3 + h * 0.45, Math.sin(ang) * r);
                cone.userData.baseY = cone.position.y;
                cone.userData.phase = i * 1.1;
                flameGroup.add(cone);
                flames.push(cone);
            }
            const fireLight = new THREE.PointLight(0xff7722, 18, 16, 1.5);
            fireLight.position.set(0, 1.35, 0);
            flameGroup.add(fireLight);

            // Subtle rising smoke puffs
            const smokeMat = new THREE.MeshBasicMaterial({ color: 0x666666, transparent: true, opacity: 0.26 });
            const smokePuffs: THREE.Mesh[] = [];
            for (let s = 0; s < 4; s++) {
                const puff = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28 + s * 0.08, 0), smokeMat);
                puff.position.set(0, 1.4 + s * 0.65, 0);
                puff.userData.phase = s * 0.25;
                flameGroup.add(puff);
                smokePuffs.push(puff);
            }

            g.add(flameGroup);
            g.userData.animateCampfire = (ts: number) => {
                const t = ts * 0.008;
                for (let i = 0; i < flames.length; i++) {
                    const f = flames[i];
                    const ph = f.userData.phase;
                    const sy = 0.82 + 0.35 * Math.sin(t * 1.7 + ph) + 0.18 * Math.sin(t * 3.1 + ph * 2);
                    f.scale.set(0.92 + 0.12 * Math.cos(t * 2.1 + ph), sy, 0.92 + 0.12 * Math.sin(t * 1.9 + ph));
                    f.position.y = f.userData.baseY + (sy - 1.0) * 0.22;
                }
                fireLight.intensity = 14 + Math.sin(t * 2.3) * 4 + Math.sin(t * 5.1) * 2.5;
                for (let s = 0; s < smokePuffs.length; s++) {
                    const p = smokePuffs[s];
                    const cycle = (ts * 0.00045 + p.userData.phase) % 1.0;
                    p.position.set(
                        Math.sin(cycle * Math.PI * 2 + s) * (0.25 + cycle * 0.4),
                        1.25 + cycle * 2.4,
                        Math.cos(cycle * Math.PI * 2 + s) * (0.2 + cycle * 0.3)
                    );
                    const sc = 0.65 + cycle * 1.15;
                    p.scale.setScalar(sc);
                }
            };
            return g;
        }
        case PoiType.TRAIN_TUNNEL:
            return PoiGenerator.createTrainTunnel([
                new THREE.Vector3(0, 0, -10),
                new THREE.Vector3(0, 0, 10)
            ]);
        case PoiType.MAST:
            return PoiGenerator.createMast();
        case PoiType.FARM:
            return PoiGenerator.createFarm();
        case PoiType.EGG_FARM:
            return PoiGenerator.createEggFarm();
        case PoiType.BARN:
            return PoiGenerator.createBarn();
        case PoiType.DEALERSHIP:
            return PoiGenerator.createDealership();
        case PoiType.SCRAP_CRANE: {
            const g = PoiGenerator.createScrapCrane();
            const sway = g.userData.swayPivot as THREE.Object3D | undefined;
            if (sway) {
                g.userData.onViewerTick = (t: number) => {
                    sway.rotation.z = Math.sin(t * 1.15) * 0.06;
                    sway.rotation.x = Math.cos(t * 0.85) * 0.04;
                };
            }
            return g;
        }

        case PoiType.TRAIN_YARD: {
            const g = new THREE.Group();
            const base = new THREE.Mesh(new THREE.BoxGeometry(16, 0.4, 12), MATERIALS.gravel);
            base.position.y = 0.2;
            g.add(base);
            // Steel rail tracks
            const railGeo = new THREE.BoxGeometry(15, 0.14, 0.14);
            for (const rz of [-1.2, 1.2]) {
                const rail = new THREE.Mesh(railGeo, MATERIALS.steel);
                rail.position.set(0, 0.48, rz);
                g.add(rail);
            }
            // Classic freight carriage
            const car = new THREE.Mesh(new THREE.BoxGeometry(11, 3.6, 3.2), MATERIALS.brownBrick);
            car.position.set(0, 2.6, 0);
            g.add(car);
            const roof = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.45, 3.5), MATERIALS.blackMetal);
            roof.position.set(0, 4.55, 0);
            g.add(roof);
            return g;
        }

        case PoiType.CAVE_ENTRANCE:
            return buildCaveEntranceModel(false);

        case PoiType.MOUNTAIN_VAULT:
            return buildMountainVaultModel(false);

        case PoiType.SCRAPYARD: {
            const g = new THREE.Group();
            const pad = new THREE.Mesh(new THREE.CylinderGeometry(7.5, 7.8, 0.4, 12), MATERIALS.gravel);
            pad.position.y = 0.2;
            g.add(pad);
            const v1 = VehicleGenerator.createVehicle(undefined, 0.9, false);
            v1.position.set(-1.2, 0.4, 0.4);
            v1.rotation.y = 0.35;
            g.add(v1);
            const v2 = VehicleGenerator.createVehicle(undefined, 0.85, false);
            v2.position.set(-0.9, 2.1, 0.2);
            v2.rotation.y = -0.25;
            g.add(v2);
            const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.2, 8), new THREE.MeshStandardMaterial({ color: 0xaa2211, roughness: 0.6 }));
            barrel.position.set(3.2, 1.0, 1.6);
            g.add(barrel);
            return g;
        }

        default:
            return PoiGenerator.createFarm();
    }
}

const PoiPreview: React.FC<PoiPreviewProps> = React.memo(({ poiType, isLocked = false, autoReady = false }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [isVisible, setIsVisible] = useState(autoReady);
    const [size, setSize] = useState({ width: 0, height: 0 });
    const hoveredRef = useRef(false);
    const renderOnceRef = useRef<(() => void) | null>(null);
    const startLoopRef = useRef<(() => void) | null>(null);

    // Interactive orbit state (refs = zero React re-renders during drag/animate)
    const orbitRef = useRef({
        dragging: false,
        lastX: 0,
        lastY: 0,
        yaw: 0.65,
        pitch: 0.42,
        zoom: 1.0
    });

    useEffect(() => {
        if (!containerRef.current || autoReady) return;
        const obs = new IntersectionObserver(
            ([entry]) => setIsVisible(entry.isIntersecting),
            { threshold: 0.08 }
        );
        obs.observe(containerRef.current);
        return () => obs.disconnect();
    }, [autoReady]);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;
        const obs = new ResizeObserver((entries) => {
            if (!entries.length) return;
            const { width, height } = entries[0].contentRect;
            if (width > 0 && height > 0) {
                setSize({ width: Math.floor(width), height: Math.floor(height) });
            }
        });
        obs.observe(el);
        return () => obs.disconnect();
    }, []);

    useEffect(() => {
        if (!isVisible || size.width < 10 || size.height < 10 || !canvasRef.current) return;

        const targetCanvas = canvasRef.current;
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(42, size.width / size.height, 0.2, 600);

        const hemi = new THREE.HemisphereLight(0xcce2ff, 0x332b24, isLocked ? 0.35 : 1.1);
        scene.add(hemi);
        const key = new THREE.DirectionalLight(0xfff4e0, isLocked ? 0.5 : 1.7);
        key.position.set(35, 60, 40);
        scene.add(key);
        const rim = new THREE.DirectionalLight(0x66aaff, isLocked ? 0.8 : 0.7);
        rim.position.set(-40, 25, -35);
        scene.add(rim);

        const root = new THREE.Group();
        const model = buildPoiPreviewModel(poiType);

        if (isLocked) {
            model.traverse((child) => {
                if ((child as THREE.Mesh).isMesh) {
                    (child as THREE.Mesh).material = SILHOUETTE_MAT;
                }
            });
        }

        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const center = box.getCenter(new THREE.Vector3());
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        const radius = Math.max(2.0, sphere.radius);

        // Render live animated roof fire + smoke + warm flicker in Model Viewer for burning POIs!
        const effectsList = !isLocked && Array.isArray(model.userData?.effects) ? model.userData.effects : null;
        const fireEff = effectsList ? effectsList.find((e: any) => e && e.type === EffectType.FIRE) : null;
        let animateRoofFire: ((tSec: number) => void) | null = null;
        if (fireEff) {
            const fireGroup = new THREE.Group();
            const roofY = box.max.y * 0.82;
            fireGroup.position.set(center.x, roofY, center.z);
            const flames: Array<{ mesh: THREE.Mesh; baseX: number; baseZ: number; baseScale: number; phase: number; speed: number }> = [];
            const smokes: Array<{ mesh: THREE.Mesh; baseX: number; baseZ: number; phase: number }> = [];

            const flameGeo = new THREE.ConeGeometry(0.95, 2.8, 7);
            const outerMat = new THREE.MeshBasicMaterial({ color: 0xff5a14, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false });
            const innerMat = new THREE.MeshBasicMaterial({ color: 0xffd154, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false });
            const smokeGeo = new THREE.DodecahedronGeometry(1.15, 0);
            const smokeMat = new THREE.MeshStandardMaterial({ color: 0x26262a, roughness: 1.0, transparent: true, opacity: 0.55, depthWrite: false });

            const spanX = Math.max(3.5, (box.max.x - box.min.x) * 0.34);
            const spanZ = Math.max(2.5, (box.max.z - box.min.z) * 0.28);
            for (let i = 0; i < 12; i++) {
                const a = (i / 12) * Math.PI * 2;
                const rFrac = 0.25 + ((i * 37) % 10) * 0.075;
                const bx = Math.cos(a) * spanX * rFrac;
                const bz = Math.sin(a) * spanZ * rFrac;
                const sc = 0.75 + (i % 4) * 0.32;
                const fm = new THREE.Mesh(flameGeo, i % 3 === 0 ? innerMat : outerMat);
                fm.position.set(bx, 1.1 * sc, bz);
                fm.scale.set(sc, sc * 1.2, sc);
                fireGroup.add(fm);
                flames.push({ mesh: fm, baseX: bx, baseZ: bz, baseScale: sc, phase: i * 1.37, speed: 6.5 + (i % 5) * 1.4 });
            }
            for (let i = 0; i < 6; i++) {
                const sm = new THREE.Mesh(smokeGeo, smokeMat);
                const bx = ((i % 3) - 1) * spanX * 0.32;
                const bz = (i < 3 ? -0.25 : 0.25) * spanZ;
                fireGroup.add(sm);
                smokes.push({ mesh: sm, baseX: bx, baseZ: bz, phase: i * 1.05 });
            }
            const fireLight = new THREE.PointLight(0xff6b1a, 28, Math.max(24, radius * 2.2), 1.4);
            fireLight.position.set(0, 3.8, 0);
            fireGroup.add(fireLight);
            model.add(fireGroup);

            animateRoofFire = (tSec: number) => {
                for (let i = 0; i < flames.length; i++) {
                    const f = flames[i];
                    const flick = Math.sin(tSec * f.speed + f.phase);
                    const sway = Math.cos(tSec * (f.speed * 0.7) + f.phase) * 0.16;
                    f.mesh.scale.set(
                        f.baseScale * (0.9 + flick * 0.15),
                        f.baseScale * (1.15 + flick * 0.35),
                        f.baseScale * (0.9 - flick * 0.12)
                    );
                    f.mesh.rotation.z = sway;
                    f.mesh.position.y = f.baseScale * (1.05 + flick * 0.25);
                }
                for (let i = 0; i < smokes.length; i++) {
                    const s = smokes[i];
                    const u = (tSec * 0.35 + s.phase) % 1.0;
                    s.mesh.position.set(s.baseX + Math.sin(tSec * 1.2 + s.phase) * 0.6, 2.2 + u * 6.5, s.baseZ);
                    const sc = 0.65 + u * 1.6;
                    s.mesh.scale.setScalar(sc);
                }
                fireLight.intensity = 24 + Math.sin(tSec * 11.5) * 6 + Math.cos(tSec * 17.3) * 4;
            };
        }

        model.position.sub(center);
        root.add(model);
        scene.add(root);

        const baseDist = (radius / Math.sin(THREE.MathUtils.degToRad(camera.fov * 0.5))) * 1.18;

        let rafId = 0;
        let lastTs = performance.now();

        const renderFrame = (ts: number, dt: number) => {
            const orb = orbitRef.current;
            const dist = baseDist * orb.zoom;
            const cosP = Math.cos(orb.pitch);
            camera.position.set(
                Math.sin(orb.yaw) * cosP * dist,
                Math.sin(orb.pitch) * dist,
                Math.cos(orb.yaw) * cosP * dist
            );
            if (model.userData.rotatingHub) {
                model.userData.rotatingHub.rotation.y += dt * 2.8;
            }
            if (model.userData.pulsingBeaconMat) {
                const pulse = 0.5 + 0.5 * Math.sin(ts * 0.008);
                const sharp = pulse * pulse * pulse;
                model.userData.pulsingBeaconMat.emissiveIntensity = 0.5 + sharp * 9.5;
                if (model.userData.pulsingBeamMat) {
                    model.userData.pulsingBeamMat.opacity = 0.1 + sharp * 0.52;
                }
                if (model.userData.pulsingBeaconLight) {
                    model.userData.pulsingBeaconLight.intensity = 1.5 + sharp * 22.0;
                }
            }
            if (typeof model.userData?.animateCampfire === 'function') {
                model.userData.animateCampfire(ts);
            }
            if (typeof model.userData?.onViewerTick === 'function') {
                model.userData.onViewerTick(ts * 0.001);
            }
            if (animateRoofFire) {
                animateRoofFire(ts * 0.001);
            }
            camera.lookAt(0, 0, 0);
            SharedPreviewRenderer.renderToCanvas(scene, camera, targetCanvas, size.width, size.height, 1.25);
        };

        const animate = (ts: number) => {
            const orb = orbitRef.current;
            if (!hoveredRef.current && !orb.dragging) {
                rafId = 0;
                return;
            }
            rafId = requestAnimationFrame(animate);
            const dt = Math.min(0.05, (ts - lastTs) * 0.001);
            lastTs = ts;
            if (!orb.dragging) orb.yaw += dt * 0.35;
            renderFrame(ts, dt);
        };

        const startLoop = () => {
            if (!rafId) {
                lastTs = performance.now();
                rafId = requestAnimationFrame(animate);
            }
        };

        renderOnceRef.current = () => renderFrame(performance.now(), 0);
        startLoopRef.current = startLoop;
        renderFrame(performance.now(), 0);

        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            renderOnceRef.current = null;
            startLoopRef.current = null;
            root.traverse(disposeNode);
            scene.clear();
        };
    }, [isVisible, size.width, size.height, poiType, isLocked]);

    const onPointerDown = (e: React.PointerEvent) => {
        e.stopPropagation();
        orbitRef.current.dragging = true;
        orbitRef.current.lastX = e.clientX;
        orbitRef.current.lastY = e.clientY;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        startLoopRef.current?.();
    };

    const onPointerMove = (e: React.PointerEvent) => {
        if (!orbitRef.current.dragging) return;
        e.stopPropagation();
        const dx = e.clientX - orbitRef.current.lastX;
        const dy = e.clientY - orbitRef.current.lastY;
        orbitRef.current.lastX = e.clientX;
        orbitRef.current.lastY = e.clientY;
        orbitRef.current.yaw -= dx * 0.01;
        orbitRef.current.pitch = THREE.MathUtils.clamp(orbitRef.current.pitch + dy * 0.008, 0.08, 1.25);
    };

    const onPointerUp = (e: React.PointerEvent) => {
        orbitRef.current.dragging = false;
        try {
            (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        } catch { /* ignore */ }
    };

    const onWheel = (e: React.WheelEvent) => {
        e.stopPropagation();
        const next = orbitRef.current.zoom + (e.deltaY > 0 ? 0.1 : -0.1);
        orbitRef.current.zoom = THREE.MathUtils.clamp(next, 0.55, 1.65);
        renderOnceRef.current?.();
    };

    return (
        <div
            ref={containerRef}
            onPointerEnter={() => { hoveredRef.current = true; startLoopRef.current?.(); }}
            onPointerLeave={() => { hoveredRef.current = false; }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onWheel={onWheel}
            className="w-full h-full relative select-none cursor-grab active:cursor-grabbing bg-gradient-to-b from-zinc-900/90 via-zinc-950/95 to-black overflow-hidden"
        >
            <canvas ref={canvasRef} className="w-full h-full block pointer-events-none" />
            {isLocked && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <span className="text-4xl font-black text-zinc-600/80">
                        ?
                    </span>
                </div>
            )}
        </div>
    );
});

export default PoiPreview;
