import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getSharedGlowTexture } from '../materials';
import { CollectibleType } from '../../../game/session/SectorTypes';

// --- PERFORMANCE CACHE (Zero-GC) ---
const cache: Record<string, any> = {};
// Cache för färdiga ihopsatta modeller (Prefabs)
const prefabCache: Record<string, THREE.Group> = {};

const getGeo = (key: string, create: () => THREE.BufferGeometry) => {
    if (!cache[key]) {
        const g = create();
        g.userData.isSharedAsset = true;
        cache[key] = g;
    }
    return cache[key];
};

const getMat = (key: string, create: () => THREE.Material) => {
    if (!cache[key]) {
        const m = create();
        m.userData.isSharedAsset = true;
        cache[key] = m;
    }
    return cache[key];
};

// --- PROCEDURAL DIFFUSE & BUMP TEXTURE GENERATORS (Cached once, Zero-GC) ---
const getTex = (key: string, create: () => THREE.Texture): THREE.Texture => {
    if (!cache[key]) {
        const t = create();
        t.userData.isSharedAsset = true;
        cache[key] = t;
    }
    return cache[key];
};

function makeCanvasPair(size: number, draw: (ctx: CanvasRenderingContext2D, bctx: CanvasRenderingContext2D) => void): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const b = document.createElement('canvas');
    b.width = size; b.height = size;
    draw(c.getContext('2d')!, b.getContext('2d')!);
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping; map.wrapT = THREE.RepeatWrapping;
    map.userData.isSharedAsset = true;
    const bump = new THREE.CanvasTexture(b);
    bump.wrapS = THREE.RepeatWrapping; bump.wrapT = THREE.RepeatWrapping;
    bump.userData.isSharedAsset = true;
    return { map, bump };
}

function getCollectibleTextures(kind: string): { map?: THREE.CanvasTexture; bump?: THREE.CanvasTexture } {
    if (typeof document === 'undefined') return {};
    const cacheKey = `col_tex_${kind}`;
    if (cache[cacheKey]) return cache[cacheKey];

    let result: { map?: THREE.CanvasTexture; bump?: THREE.CanvasTexture } = {};

    if (kind === 'wood_hickory') {
        result = makeCanvasPair(256, (ctx, bctx) => {
            ctx.fillStyle = '#7c4e24'; ctx.fillRect(0, 0, 256, 256);
            bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, 256, 256);
            for (let i = 0; i < 90; i++) {
                const x = (i * 17) % 256;
                ctx.fillStyle = i % 2 === 0 ? 'rgba(42,22,8,0.28)' : 'rgba(176,124,68,0.22)';
                ctx.fillRect(x, 0, 2 + (i % 3), 256);
                bctx.fillStyle = i % 2 === 0 ? '#5a5a5a' : '#a8a8a8';
                bctx.fillRect(x, 0, 2, 256);
            }
        });
    } else if (kind === 'forged_iron') {
        result = makeCanvasPair(256, (ctx, bctx) => {
            ctx.fillStyle = '#2a2c30'; ctx.fillRect(0, 0, 256, 256);
            bctx.fillStyle = '#7c7c7c'; bctx.fillRect(0, 0, 256, 256);
            for (let i = 0; i < 320; i++) {
                const x = (i * 53) % 256;
                const y = (i * 97) % 256;
                const r = 3 + (i % 9);
                const v = 32 + (i % 28);
                ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
                ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
                const bv = 90 + (i % 80);
                bctx.fillStyle = `rgb(${bv},${bv},${bv})`;
                bctx.beginPath(); bctx.arc(x, y, r, 0, Math.PI * 2); bctx.fill();
            }
        });
    } else if (kind === 'leather_black') {
        result = makeCanvasPair(256, (ctx, bctx) => {
            ctx.fillStyle = '#18181b'; ctx.fillRect(0, 0, 256, 256);
            bctx.fillStyle = '#606060'; bctx.fillRect(0, 0, 256, 256);
            for (let i = 0; i < 900; i++) {
                const x = (i * 41) % 256;
                const y = (i * 73) % 256;
                const r = 2 + (i % 3);
                ctx.fillStyle = i % 2 === 0 ? '#232329' : '#111114';
                ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
                bctx.fillStyle = i % 2 === 0 ? '#b0b0b0' : '#404040';
                bctx.beginPath(); bctx.arc(x, y, r, 0, Math.PI * 2); bctx.fill();
            }
        });
    } else if (kind === 'phone_screen') {
        const c = document.createElement('canvas');
        c.width = 256; c.height = 512;
        const ctx = c.getContext('2d')!;
        // Dark night-mode iMessage UI
        ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, 256, 512);
        // Top status bar
        ctx.fillStyle = '#1e293b'; ctx.fillRect(0, 0, 256, 52);
        ctx.fillStyle = '#e2e8f0'; ctx.font = 'bold 18px sans-serif'; ctx.fillText('21:43', 16, 33);
        ctx.fillStyle = '#ef4444'; ctx.fillRect(204, 18, 34, 16); // Low battery 3%
        ctx.fillStyle = '#f8fafc'; ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText('Pappa', 128, 34);
        ctx.textAlign = 'left';

        // Received grey bubble
        ctx.fillStyle = '#334155';
        ctx.fillRect(16, 76, 174, 58);
        ctx.fillStyle = '#f1f5f9'; ctx.font = '15px sans-serif';
        ctx.fillText('Var är ni??', 28, 102);
        ctx.fillText('Svara!', 28, 122);

        // Sent blue bubbles (Loke's desperate messages)
        ctx.fillStyle = '#0284c7';
        ctx.fillRect(58, 154, 182, 74);
        ctx.fillStyle = '#ffffff'; ctx.font = 'bold 15px sans-serif';
        ctx.fillText('Pappa!! Kan inte', 70, 180);
        ctx.fillText('ringa dig!', 70, 200);
        ctx.fillText('Hjälp oss!!', 70, 220);

        ctx.fillStyle = '#0284c7';
        ctx.fillRect(46, 246, 194, 72);
        ctx.fillStyle = '#ffffff';
        ctx.fillText('Någon satte eld', 58, 272);
        ctx.fillText('på bilarna vid', 58, 292);
        ctx.fillText('SMU-gården!', 58, 312);

        // Red failed delivery alert
        ctx.fillStyle = '#ef4444'; ctx.font = 'bold 14px sans-serif';
        ctx.fillText('! Ej levererat — Ingen täckning', 24, 348);

        // Cracked screen glass spiderweb + dead ink bleed
        ctx.fillStyle = 'rgba(0,0,0,0.92)';
        ctx.beginPath(); ctx.arc(54, 388, 26, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(226,232,240,0.75)';
        ctx.lineWidth = 2;
        const rays = [[-60, -180], [180, -240], [190, -40], [160, 110], [-40, 120], [90, -340]];
        for (const [dx, dy] of rays) {
            ctx.beginPath(); ctx.moveTo(54, 388);
            ctx.lineTo(54 + dx * 0.45, 388 + dy * 0.45 + 12);
            ctx.lineTo(54 + dx, 388 + dy);
            ctx.stroke();
        }
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.userData.isSharedAsset = true;
        result = { map: tex };
    } else if (kind === 'jacket_quilt') {
        result = makeCanvasPair(256, (ctx, bctx) => {
            ctx.fillStyle = '#9d4f8f'; ctx.fillRect(0, 0, 256, 256);
            bctx.fillStyle = '#d0d0d0'; bctx.fillRect(0, 0, 256, 256);
            // Horizontal quilted puffer seams + soft fabric grain
            for (let y = 0; y < 256; y += 32) {
                const grad = ctx.createLinearGradient(0, y, 0, y + 32);
                grad.addColorStop(0, '#6e3263');
                grad.addColorStop(0.25, '#ad5b9e');
                grad.addColorStop(0.75, '#9d4f8f');
                grad.addColorStop(1, '#5d2853');
                ctx.fillStyle = grad;
                ctx.fillRect(0, y, 256, 32);

                const bgrad = bctx.createLinearGradient(0, y, 0, y + 32);
                bgrad.addColorStop(0, '#282828');
                bgrad.addColorStop(0.5, '#f0f0f0');
                bgrad.addColorStop(1, '#282828');
                bctx.fillStyle = bgrad;
                bctx.fillRect(0, y, 256, 32);
            }
        });
    } else if (kind === 'diary_cover') {
        result = makeCanvasPair(256, (ctx, bctx) => {
            // Worn gothic black pebbled leather with subtle scuffs & stitched border
            ctx.fillStyle = '#151518'; ctx.fillRect(0, 0, 256, 256);
            bctx.fillStyle = '#707070'; bctx.fillRect(0, 0, 256, 256);
            for (let i = 0; i < 1100; i++) {
                const x = (i * 47) % 256; const y = (i * 83) % 256;
                const r = 1.5 + (i % 3);
                ctx.fillStyle = i % 3 === 0 ? '#242429' : (i % 3 === 1 ? '#0e0e11' : '#1b1b20');
                ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
                bctx.fillStyle = i % 2 === 0 ? '#a8a8a8' : '#454545';
                bctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); bctx.fill();
            }
            // Light wear scuffs along spine & corners
            ctx.fillStyle = 'rgba(130, 125, 120, 0.14)';
            ctx.fillRect(0, 0, 20, 256);
            ctx.fillRect(236, 0, 20, 28);
            ctx.fillRect(232, 224, 24, 32);
            // Subtle worn silver-grey embossed border
            ctx.strokeStyle = '#52525b'; ctx.lineWidth = 3;
            ctx.strokeRect(18, 18, 220, 220);
            bctx.strokeStyle = '#d8d8d8'; bctx.lineWidth = 3;
            bctx.strokeRect(18, 18, 220, 220);

            // Gothic silver/bone skull emblem centered on front cover
            const drawSkull = (target: CanvasRenderingContext2D, mainCol: string, darkCol: string) => {
                target.save();
                target.translate(128, 122);
                // Cranium
                target.fillStyle = mainCol;
                target.beginPath(); target.arc(0, -10, 34, 0, Math.PI * 2); target.fill();
                // Cheekbones & jaw
                target.fillRect(-20, 10, 40, 24);
                target.beginPath(); target.arc(-22, 8, 12, 0, Math.PI * 2); target.fill();
                target.beginPath(); target.arc(22, 8, 12, 0, Math.PI * 2); target.fill();
                // Eye sockets
                target.fillStyle = darkCol;
                target.beginPath(); target.ellipse(-13, -6, 9, 11, -0.15, 0, Math.PI * 2); target.fill();
                target.beginPath(); target.ellipse(13, -6, 9, 11, 0.15, 0, Math.PI * 2); target.fill();
                // Nasal cavity (inverted heart/triangle)
                target.beginPath();
                target.moveTo(0, 4); target.lineTo(-5, 16); target.lineTo(5, 16);
                target.closePath(); target.fill();
                // Teeth gaps
                for (let tx = -12; tx <= 12; tx += 6) {
                    target.fillRect(tx - 1, 22, 2, 12);
                }
                target.restore();
            };
            drawSkull(ctx, '#d4d4d8', '#121215');
            drawSkull(bctx, '#f2f2f2', '#202020');
        });
    } else if (kind === 'teddy_plush') {
        result = makeCanvasPair(256, (ctx, bctx) => {
            ctx.fillStyle = '#8a5228'; ctx.fillRect(0, 0, 256, 256);
            bctx.fillStyle = '#7a7a7a'; bctx.fillRect(0, 0, 256, 256);
            for (let i = 0; i < 1400; i++) {
                const x = (i * 37) % 256; const y = (i * 67) % 256;
                ctx.fillStyle = i % 3 === 0 ? '#6e3d19' : (i % 3 === 1 ? '#a36536' : '#7b4821');
                ctx.fillRect(x, y, 4, 2);
                bctx.fillStyle = i % 2 === 0 ? '#c8c8c8' : '#404040';
                bctx.fillRect(x, y, 4, 2);
            }
        });
    } else if (kind === 'scarf_knit') {
        result = makeCanvasPair(256, (ctx, bctx) => {
            ctx.fillStyle = '#991b1b'; ctx.fillRect(0, 0, 256, 256);
            bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, 256, 256);
            // Nordic winter knit stripes & chevron stitches
            ctx.fillStyle = '#f8fafc';
            ctx.fillRect(0, 48, 256, 18); ctx.fillRect(0, 176, 256, 18);
            ctx.fillStyle = '#1e293b';
            ctx.fillRect(0, 74, 256, 10); ctx.fillRect(0, 160, 256, 10);
            for (let y = 0; y < 256; y += 8) {
                for (let x = 0; x < 256; x += 8) {
                    bctx.fillStyle = ((x + y) & 8) ? '#d8d8d8' : '#484848';
                    bctx.fillRect(x, y, 6, 6);
                }
            }
        });
    } else if (kind === 'badge_id_card') {
        const c = document.createElement('canvas');
        c.width = 256; c.height = 160;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#f1f5f9'; ctx.fillRect(0, 0, 256, 160);
        ctx.fillStyle = '#1e3a8a'; ctx.fillRect(0, 0, 256, 36);
        ctx.fillStyle = '#facc15'; ctx.font = 'bold 20px sans-serif'; ctx.fillText('POLISEN', 14, 25);
        ctx.fillStyle = '#60a5fa'; ctx.fillRect(16, 48, 64, 80);
        ctx.fillStyle = '#1e293b'; ctx.beginPath(); ctx.arc(48, 76, 16, 0, Math.PI * 2); ctx.fill();
        ctx.fillRect(28, 96, 40, 28);
        ctx.fillStyle = '#334155';
        ctx.fillRect(96, 56, 130, 10); ctx.fillRect(96, 76, 105, 8); ctx.fillRect(96, 94, 120, 8);
        ctx.fillStyle = '#0f172a';
        for (let bx = 96; bx < 228; bx += 6) ctx.fillRect(bx, 118, (bx % 12 === 0) ? 3 : 1.5, 22);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.userData.isSharedAsset = true;
        result = { map: tex };
    }

    cache[cacheKey] = result;
    return result;
}

export const CollectibleModels = {
    createCollectible: (type: string): THREE.Group => {
        // If we've already built this type of model once, return a clone!
        if (prefabCache[type]) {
            const clone = prefabCache[type].clone();
            clone.userData = { type }; // Set userData on the clone
            return clone;
        }

        const group = new THREE.Group();
        group.userData = { type };

        switch (Number(type)) {
            case CollectibleType.PACIFIER: {
                const colorSageGreen = 0x8a9a86;
                const colorNaturalRubber = 0xe0b976;

                const matGreen = getMat('pacifier_green', () => new THREE.MeshStandardMaterial({ color: colorSageGreen, roughness: 0.45, metalness: 0.06 }));
                const matRubber = getMat('pacifier_rubber', () => new THREE.MeshStandardMaterial({ color: colorNaturalRubber, roughness: 0.22, metalness: 0.02, transparent: true, opacity: 0.92 }));
                const matHole = getMat('pacifier_hole_mat', () => new THREE.MeshBasicMaterial({ color: 0x111111 }));

                const hub = new THREE.Mesh(getGeo('pacifier_hub', () => new THREE.CylinderGeometry(0.045, 0.045, 0.06, 16)), matGreen);
                hub.position.y = -0.01;
                group.add(hub);

                const shieldDome = new THREE.Mesh(getGeo('pacifier_dome', () => new THREE.CylinderGeometry(0.15, 0.11, 0.03, 24)), matGreen);
                shieldDome.position.y = 0.02;
                group.add(shieldDome);

                const shieldRim = new THREE.Mesh(getGeo('pacifier_rim', () => new THREE.TorusGeometry(0.145, 0.015, 8, 24)), matGreen);
                shieldRim.rotation.x = Math.PI / 2;
                shieldRim.position.y = 0.035;
                group.add(shieldRim);

                const holeGeo = getGeo('pacifier_hole', () => new THREE.CylinderGeometry(0.018, 0.018, 0.04, 8));
                for (let i = 0; i < 3; i++) {
                    const angle = (i * Math.PI * 2) / 3;
                    const hole = new THREE.Mesh(holeGeo, matHole);
                    hole.position.set(Math.cos(angle) * 0.09, 0.025, Math.sin(angle) * 0.09);
                    group.add(hole);
                }

                const ring = new THREE.Mesh(getGeo('pacifier_ring', () => new THREE.TorusGeometry(0.07, 0.018, 8, 16)), matGreen);
                ring.position.y = -0.04;
                group.add(ring);

                const nipplePoints = [
                    new THREE.Vector2(0.001, 0.0), new THREE.Vector2(0.028, 0.0), new THREE.Vector2(0.022, 0.05),
                    new THREE.Vector2(0.045, 0.12), new THREE.Vector2(0.040, 0.16), new THREE.Vector2(0.001, 0.18)
                ];
                const nipple = new THREE.Mesh(getGeo('pacifier_nipple_cherry', () => new THREE.LatheGeometry(nipplePoints, 16)), matRubber);
                nipple.position.y = 0.03;
                group.add(nipple);
                break;
            }

            case CollectibleType.AXE: {
                const woodTex = getCollectibleTextures('wood_hickory');
                const ironTex = getCollectibleTextures('forged_iron');
                const matWood = getMat('axe_wood_mat', () => new THREE.MeshStandardMaterial({ map: woodTex.map, bumpMap: woodTex.bump, bumpScale: 0.02, roughness: 0.82 }));
                const matForged = getMat('axe_forged_mat', () => new THREE.MeshStandardMaterial({ map: ironTex.map, bumpMap: ironTex.bump, bumpScale: 0.03, metalness: 0.78, roughness: 0.52 }));
                const matEdge = getMat('axe_edge_mat', () => new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.94, roughness: 0.14 }));

                const axeGroup = new THREE.Group();

                const handleShape = new THREE.Shape();
                handleShape.moveTo(-0.025, 0.55); handleShape.lineTo(0.025, 0.55); handleShape.lineTo(0.015, 0.1);
                handleShape.lineTo(0.04, -0.2); handleShape.lineTo(0.07, -0.45); handleShape.lineTo(0.0, -0.55);
                handleShape.lineTo(-0.05, -0.2); handleShape.lineTo(-0.015, 0.1);

                const handleExtrude = { depth: 0.04, bevelEnabled: true, bevelSegments: 2, steps: 1, bevelSize: 0.01, bevelThickness: 0.01 };
                const handleGeo = getGeo('axe_handle_centered', () => {
                    const geo = new THREE.ExtrudeGeometry(handleShape, handleExtrude);
                    geo.translate(0, 0, -0.02);
                    return geo;
                });
                const handle = new THREE.Mesh(handleGeo, matWood);
                axeGroup.add(handle);

                const headShape = new THREE.Shape();
                headShape.moveTo(-0.12, 0.08); headShape.lineTo(0.05, 0.08); headShape.lineTo(0.18, 0.12);
                headShape.lineTo(0.18, -0.22); headShape.lineTo(0.08, -0.1); headShape.lineTo(0.05, -0.08); headShape.lineTo(-0.12, -0.08);

                const headExtrude = { depth: 0.06, bevelEnabled: true, bevelSegments: 1, steps: 1, bevelSize: 0.005, bevelThickness: 0.005 };
                const headGeo = getGeo('axe_head_forged', () => {
                    const geo = new THREE.ExtrudeGeometry(headShape, headExtrude);
                    geo.translate(0, 0, -0.03);
                    return geo;
                });
                const head = new THREE.Mesh(headGeo, matForged);
                head.position.y = 0.45;
                axeGroup.add(head);

                const edgeShape = new THREE.Shape();
                edgeShape.moveTo(0.16, 0.115); edgeShape.lineTo(0.24, 0.13); edgeShape.lineTo(0.24, -0.24); edgeShape.lineTo(0.16, -0.20);

                const edgeExtrude = { depth: 0.02, bevelEnabled: true, bevelSegments: 1, steps: 1, bevelSize: 0.005, bevelThickness: 0.005 };
                const edgeGeo = getGeo('axe_edge_silver', () => {
                    const geo = new THREE.ExtrudeGeometry(edgeShape, edgeExtrude);
                    geo.translate(0, 0, -0.01);
                    return geo;
                });
                const edge = new THREE.Mesh(edgeGeo, matEdge);
                edge.position.y = 0.45;
                axeGroup.add(edge);

                group.add(axeGroup);
                break;
            }

            case CollectibleType.BADGE: {
                const badgeGroup = new THREE.Group();
                const leatherTex = getCollectibleTextures('leather_black');
                const idTex = getCollectibleTextures('badge_id_card');

                const matGold = getMat('badge_gold_mat', () => new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.92, roughness: 0.14 }));
                const matBlue = getMat('badge_blue_mat', () => new THREE.MeshStandardMaterial({ color: 0x1e3f66, metalness: 0.15, roughness: 0.42 }));
                const matOffWhite = getMat('badge_white_basic', () => new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5 }));
                const matIdCard = getMat('badge_id_card_mat', () => new THREE.MeshStandardMaterial({ map: idTex.map, roughness: 0.35, metalness: 0.05 }));
                const matLeather = getMat('badge_leather', () => new THREE.MeshStandardMaterial({ map: leatherTex.map, bumpMap: leatherTex.bump, bumpScale: 0.025, roughness: 0.85 }));

                const walletW = 0.9; const walletH = 1.15;

                const walletTop = new THREE.Mesh(getGeo('badge_wallet_top', () => new THREE.BoxGeometry(walletW, walletH, 0.04)), matLeather);
                badgeGroup.add(walletTop);

                const walletBottomGeo = getGeo('badge_wallet_bottom', () => {
                    const geo = new THREE.BoxGeometry(walletW, walletH, 0.03);
                    geo.translate(0, -walletH / 2, 0);
                    return geo;
                });
                const walletBottom = new THREE.Mesh(walletBottomGeo, matLeather);
                walletBottom.position.set(0, -walletH / 2, 0.015);
                walletBottom.rotation.x = -Math.PI / 3;
                badgeGroup.add(walletBottom);

                const idCard = new THREE.Mesh(getGeo('badge_id', () => new THREE.PlaneGeometry(0.74, 0.48)), matIdCard);
                idCard.position.set(0, -walletH / 2, 0.017);
                walletBottom.add(idCard);

                const shieldShape = new THREE.Shape();
                shieldShape.moveTo(0, 0.5); shieldShape.lineTo(-0.35, 0.35); shieldShape.lineTo(-0.4, -0.15);
                shieldShape.lineTo(0, -0.5); shieldShape.lineTo(0.4, -0.15); shieldShape.lineTo(0.35, 0.35); shieldShape.lineTo(0, 0.5);

                const badgeGeo = getGeo('badge_shield_geo', () => new THREE.ExtrudeGeometry(shieldShape, { depth: 0.02, bevelEnabled: false }));
                const shield = new THREE.Mesh(badgeGeo, matGold);
                shield.position.set(0, 0, 0.02);
                badgeGroup.add(shield);

                const inlay = new THREE.Mesh(badgeGeo, matBlue);
                inlay.scale.setScalar(0.85);
                inlay.position.set(0, 0, 0.035);
                badgeGroup.add(inlay);

                const topBar = new THREE.Mesh(getGeo('badge_banner_geo', () => new THREE.BoxGeometry(0.5, 0.12, 0.02)), matGold);
                topBar.position.set(0, 0.25, 0.04);
                badgeGroup.add(topBar);

                const seal = new THREE.Mesh(getGeo('badge_seal_geo', () => new THREE.CylinderGeometry(0.12, 0.12, 0.02, 16)), matOffWhite);
                seal.rotation.x = Math.PI / 2;
                seal.position.set(0, -0.05, 0.045);
                badgeGroup.add(seal);

                badgeGroup.position.y = 0.2;
                badgeGroup.rotation.x = -Math.PI / 16;
                badgeGroup.rotation.y = -Math.PI / 10;
                badgeGroup.scale.setScalar(0.7);

                group.add(badgeGroup);
                break;
            }

            case CollectibleType.PHONE: {
                const phoneGroup = new THREE.Group();
                const phoneW = 0.24; const phoneH = 0.52; const phoneD = 0.032;
                const screenTex = getCollectibleTextures('phone_screen');

                // 1. Anodized aluminum / titanium body
                const body = new THREE.Mesh(
                    getGeo('phone_body_port', () => new THREE.BoxGeometry(phoneW, phoneH, phoneD)),
                    getMat('phone_mat_dark', () => new THREE.MeshStandardMaterial({ color: 0x272a30, roughness: 0.22, metalness: 0.85 }))
                );
                phoneGroup.add(body);

                // Rear camera island + dual lenses
                const camBump = new THREE.Mesh(
                    getGeo('phone_cam_bump', () => new THREE.BoxGeometry(0.09, 0.10, 0.014)),
                    getMat('phone_cam_mat', () => new THREE.MeshStandardMaterial({ color: 0x181a1f, roughness: 0.15, metalness: 0.9 }))
                );
                camBump.position.set(-0.05, 0.17, -phoneD / 2 - 0.006);
                phoneGroup.add(camBump);

                // 2. Crisp cracked glowing iMessage display texture
                const screen = new THREE.Mesh(
                    getGeo('phone_screen_port', () => new THREE.PlaneGeometry(phoneW - 0.022, phoneH - 0.026)),
                    getMat('phone_screen_tex_mat', () => new THREE.MeshStandardMaterial({
                        map: screenTex.map,
                        emissiveMap: screenTex.map,
                        emissive: 0xdbeafe,
                        emissiveIntensity: 0.85,
                        roughness: 0.12,
                        metalness: 0.15
                    }))
                );
                screen.position.z = phoneD / 2 + 0.0015;
                phoneGroup.add(screen);

                // 3. Soft screen glow halo
                const screenGlowMat = getMat('phone_screen_glow', () => new THREE.MeshBasicMaterial({
                    map: getSharedGlowTexture(),
                    color: 0x93c5fd,
                    transparent: true,
                    blending: THREE.AdditiveBlending,
                    depthWrite: false,
                    opacity: 0.55
                }));
                const screenGlow = new THREE.Mesh(
                    getGeo('phone_glow_geo', () => new THREE.PlaneGeometry(phoneW + 0.22, phoneH + 0.22)),
                    screenGlowMat
                );
                screenGlow.position.z = phoneD / 2 + 0.008;
                phoneGroup.add(screenGlow);

                phoneGroup.rotation.x = -Math.PI / 10;
                phoneGroup.rotation.y = -Math.PI / 10;
                group.add(phoneGroup);
                break;
            }

            case CollectibleType.JACKET: {
                // Esmeralda's Goth Horseshoe Septum Piercing (polished surgical steel circular barbell with twin balls)
                const septumGroup = new THREE.Group();

                const matSteel = getMat('septum_steel_mat', () => new THREE.MeshStandardMaterial({
                    color: 0xe5e7eb,
                    metalness: 0.96,
                    roughness: 0.10
                }));
                const matSteelDark = getMat('septum_steel_thread', () => new THREE.MeshStandardMaterial({
                    color: 0x9ca3af,
                    metalness: 0.92,
                    roughness: 0.22
                }));

                const ringR = 0.20;
                const tubeR = 0.028;
                // Horseshoe open arc (~250 degrees, open at bottom like a septum circular barbell)
                const arcSpan = Math.PI * 1.44;
                const startAngle = -Math.PI * 0.5 + (Math.PI * 2 - arcSpan) * 0.5;
                const barbell = new THREE.Mesh(
                    getGeo('septum_horseshoe_arc', () => {
                        const geo = new THREE.TorusGeometry(ringR, tubeR, 14, 32, arcSpan);
                        geo.rotateZ(startAngle);
                        return geo;
                    }),
                    matSteel
                );
                septumGroup.add(barbell);

                // Two polished spherical barbell end-balls seated at the exact arc endpoints
                const ballGeo = getGeo('septum_ball_geo', () => new THREE.SphereGeometry(0.056, 14, 12));
                const collarGeo = getGeo('septum_collar_geo', () => new THREE.CylinderGeometry(0.032, 0.032, 0.018, 10));
                const endAngles = [startAngle, startAngle + arcSpan];
                for (let i = 0; i < endAngles.length; i++) {
                    const a = endAngles[i];
                    const bx = Math.cos(a) * ringR;
                    const by = Math.sin(a) * ringR;

                    const ball = new THREE.Mesh(ballGeo, matSteel);
                    ball.position.set(bx, by, 0);
                    septumGroup.add(ball);

                    const collar = new THREE.Mesh(collarGeo, matSteelDark);
                    collar.position.set(Math.cos(a) * (ringR - 0.002), Math.sin(a) * (ringR - 0.002), 0);
                    collar.rotation.z = a;
                    septumGroup.add(collar);
                }

                // Subtle silver glint sprite so the surgical steel catches the eye in snow & previews
                const glintMat = getMat('septum_glint_mat', () => new THREE.SpriteMaterial({
                    map: getSharedGlowTexture(),
                    color: 0xe2e8f0,
                    transparent: true,
                    blending: THREE.AdditiveBlending,
                    depthWrite: false,
                    opacity: 0.55
                }));
                const glint = new THREE.Sprite(glintMat);
                glint.scale.set(0.32, 0.32, 0.32);
                glint.position.set(0.08, 0.16, 0.04);
                septumGroup.add(glint);

                septumGroup.position.y = 0.05;
                septumGroup.rotation.set(0.18, -0.35, 0.08);
                septumGroup.scale.setScalar(1.15);
                group.add(septumGroup);
                break;
            }

            case CollectibleType.DIARY: {
                // Esmeralda's Goth Diary: sleek, thinner worn black leather with skull emblem & silver lock
                const bookGroup = new THREE.Group();
                const coverTex = getCollectibleTextures('diary_cover');
                const leatherTex = getCollectibleTextures('leather_black');

                const matCover = getMat('diary_cover_goth', () => new THREE.MeshStandardMaterial({ map: coverTex.map, bumpMap: coverTex.bump, bumpScale: 0.03, roughness: 0.78, metalness: 0.06 }));
                const matPages = getMat('diary_pages_white', () => new THREE.MeshStandardMaterial({ color: 0xe7e5e4, roughness: 0.96 }));
                const matLine = getMat('diary_page_lines_darker', () => new THREE.MeshBasicMaterial({ color: 0x57534e }));
                const matSilver = getMat('diary_lock_silver', () => new THREE.MeshStandardMaterial({ color: 0xd4d4d8, metalness: 0.92, roughness: 0.18 }));
                const matStrap = getMat('diary_strap_black', () => new THREE.MeshStandardMaterial({ color: 0x18181b, bumpMap: leatherTex.bump, bumpScale: 0.025, roughness: 0.82 }));

                const coverW = 0.62; const coverH = 0.84; const coverD = 0.085;

                const frontCover = new THREE.Mesh(getGeo('diary_cover_f', () => new THREE.BoxGeometry(coverW, coverH, 0.016)), matCover);
                frontCover.position.set(0.02, 0, coverD / 2);
                bookGroup.add(frontCover);

                const backCover = new THREE.Mesh(getGeo('diary_cover_b', () => new THREE.BoxGeometry(coverW, coverH, 0.016)), matCover);
                backCover.position.set(0.02, 0, -coverD / 2);
                bookGroup.add(backCover);

                const spine = new THREE.Mesh(getGeo('diary_cover_s', () => new THREE.BoxGeometry(0.024, coverH, coverD + 0.016)), matCover);
                spine.position.set(-coverW / 2 + 0.008, 0, 0);
                bookGroup.add(spine);

                const paperW = 0.56; const paperH = 0.78; const paperD = coverD - 0.014;
                const paperBlock = new THREE.Mesh(getGeo('diary_pages', () => new THREE.BoxGeometry(paperW, paperH, paperD)), matPages);
                paperBlock.position.x = 0.032;
                bookGroup.add(paperBlock);

                const lineGeo = getGeo('diary_page_line_vert', () => new THREE.BoxGeometry(paperW + 0.002, paperH + 0.002, 0.002));
                for (let i = 1; i <= 3; i++) {
                    const line = new THREE.Mesh(lineGeo, matLine);
                    const zPos = -paperD / 2 + i * (paperD / 4);
                    line.position.set(0.032, 0, zPos);
                    bookGroup.add(line);
                }

                const strap = new THREE.Mesh(getGeo('diary_strap', () => new THREE.BoxGeometry(0.65, 0.065, coverD + 0.024)), matStrap);
                strap.position.set(0.02, -0.1, 0);
                bookGroup.add(strap);

                const lockGroup = new THREE.Group();
                lockGroup.add(new THREE.Mesh(getGeo('diary_lock_b', () => new THREE.SphereGeometry(0.034, 6, 6)), matSilver));
                const lockShackle = new THREE.Mesh(getGeo('diary_lock_s', () => new THREE.TorusGeometry(0.022, 0.005, 6, 8, Math.PI)), matSilver);
                lockShackle.position.y = 0.026;
                lockGroup.add(lockShackle);
                lockGroup.position.set(0.31, -0.1, coverD / 2 + 0.026);
                lockGroup.rotation.y = Math.PI / 8;
                bookGroup.add(lockGroup);

                bookGroup.rotation.z = Math.PI / 8;
                bookGroup.rotation.y = -Math.PI / 6;

                group.add(bookGroup);
                break;
            }

            case CollectibleType.RING: {
                const ringGroup = new THREE.Group();

                const matGold = getMat('ring_gold_pure', () => new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.96, roughness: 0.1 }));
                const matDiamond = getMat('ring_diamond_cyan_mat', () => new THREE.MeshStandardMaterial({
                    color: 0xe0f2fe, emissive: 0x38bdf8, emissiveIntensity: 0.45, transparent: true, opacity: 0.92, roughness: 0.02, metalness: 0.15, flatShading: true
                }));
                const matRays = getMat('ring_rays_mat', () => new THREE.MeshBasicMaterial({
                    color: 0xffffff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false
                }));

                const band = new THREE.Mesh(getGeo('ring_band_photo', () => new THREE.TorusGeometry(0.1, 0.02, 8, 20)), matGold);
                ringGroup.add(band);

                const bezel = new THREE.Mesh(getGeo('ring_bezel_geo', () => new THREE.CylinderGeometry(0.065, 0.055, 0.03, 6)), matGold);
                bezel.position.set(0, 0.1, 0);
                ringGroup.add(bezel);

                const diamondPoints = [
                    new THREE.Vector2(0.001, -0.06), new THREE.Vector2(0.06, 0.0),
                    new THREE.Vector2(0.05, 0.03), new THREE.Vector2(0.001, 0.03)
                ];
                const mainStone = new THREE.Mesh(getGeo('ring_diamond_cut', () => new THREE.LatheGeometry(diamondPoints, 6)), matDiamond);
                mainStone.position.set(0, 0.13, 0);
                ringGroup.add(mainStone);

                const diamondGlowMat = getMat('ring_diamond_glow', () => new THREE.SpriteMaterial({
                    map: getSharedGlowTexture(),
                    color: 0xe0f2fe,
                    transparent: true,
                    blending: THREE.AdditiveBlending,
                    depthWrite: false,
                    opacity: 0.9
                }));
                const diamondGlow = new THREE.Sprite(diamondGlowMat);
                diamondGlow.scale.set(0.42, 0.42, 0.42);
                diamondGlow.position.set(0, 0.13, 0);
                ringGroup.add(diamondGlow);

                const rayGeo = getGeo('ring_ray_geo', () => {
                    const geo = new THREE.ConeGeometry(0.006, 0.15, 4);
                    geo.translate(0, 0.075, 0);
                    return geo;
                });

                for (let i = 0; i < 5; i++) {
                    const ray = new THREE.Mesh(rayGeo, matRays);
                    ray.position.set(0, 0.13, 0);
                    ray.rotation.z = (i * (Math.PI * 2)) / 5;
                    ray.rotation.x = Math.PI / 8;
                    ringGroup.add(ray);
                }

                ringGroup.rotation.y = Math.PI / 4;
                ringGroup.rotation.x = Math.PI / 12;
                group.add(ringGroup);
                break;
            }

            case CollectibleType.TEDDY: {
                const plushTex = getCollectibleTextures('teddy_plush');
                const brownMat = getMat('teddy_brown', () => new THREE.MeshStandardMaterial({ map: plushTex.map, bumpMap: plushTex.bump, bumpScale: 0.03, roughness: 0.92 }));
                const muzzleMat = getMat('teddy_muzzle', () => new THREE.MeshStandardMaterial({ color: 0xd6a77a, bumpMap: plushTex.bump, bumpScale: 0.02, roughness: 0.88 }));
                const ribbonMat = getMat('teddy_ribbon', () => new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.55 }));
                const whiteMat = getMat('teddy_white', () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }));
                const blackMat = getMat('teddy_black', () => new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.12, metalness: 0.2 }));

                const body = new THREE.Mesh(getGeo('teddy_body', () => new THREE.SphereGeometry(0.28, 12, 10)), brownMat);
                body.scale.set(1.0, 1.12, 0.9);
                group.add(body);

                const belly = new THREE.Mesh(getGeo('teddy_belly', () => new THREE.SphereGeometry(0.18, 10, 8)), muzzleMat);
                belly.position.set(0, -0.02, 0.14);
                group.add(belly);

                // Arms & legs
                const limbGeo = getGeo('teddy_limb', () => new THREE.SphereGeometry(0.10, 8, 8));
                for (const s of [-1, 1]) {
                    const arm = new THREE.Mesh(limbGeo, brownMat);
                    arm.scale.set(0.85, 1.35, 0.85);
                    arm.position.set(s * 0.26, 0.08, 0.06);
                    arm.rotation.z = s * 0.45;
                    group.add(arm);

                    const leg = new THREE.Mesh(limbGeo, brownMat);
                    leg.scale.set(0.95, 1.25, 1.2);
                    leg.position.set(s * 0.15, -0.24, 0.14);
                    group.add(leg);
                }

                // Red bowtie
                const bow = new THREE.Mesh(getGeo('teddy_bow', () => new THREE.BoxGeometry(0.16, 0.055, 0.05)), ribbonMat);
                bow.position.set(0, 0.22, 0.18);
                group.add(bow);

                const head = new THREE.Mesh(getGeo('teddy_head', () => new THREE.SphereGeometry(0.22, 12, 10)), brownMat);
                head.position.y = 0.4;
                group.add(head);

                const snout = new THREE.Mesh(getGeo('teddy_snout', () => new THREE.SphereGeometry(0.085, 8, 8)), muzzleMat);
                snout.scale.set(1.1, 0.85, 0.85);
                snout.position.set(0, 0.36, 0.17);
                group.add(snout);

                const earGeo = getGeo('teddy_ear', () => new THREE.SphereGeometry(0.08, 8, 8));
                const earL = new THREE.Mesh(earGeo, brownMat); earL.position.set(0.15, 0.56, 0); group.add(earL);
                const earR = new THREE.Mesh(earGeo, brownMat); earR.position.set(-0.15, 0.56, 0); group.add(earR);

                const eyeGeo = getGeo('teddy_eye', () => new THREE.SphereGeometry(0.036, 8, 8));
                const eyeL = new THREE.Mesh(eyeGeo, whiteMat); eyeL.position.set(0.08, 0.45, 0.18); group.add(eyeL);
                const eyeR = new THREE.Mesh(eyeGeo, whiteMat); eyeR.position.set(-0.08, 0.45, 0.18); group.add(eyeR);

                const pupilGeo = getGeo('teddy_pupil', () => new THREE.SphereGeometry(0.022, 6, 6));
                const pupilL = new THREE.Mesh(pupilGeo, blackMat); pupilL.position.set(0.08, 0.45, 0.205); group.add(pupilL);
                const pupilR = new THREE.Mesh(pupilGeo, blackMat); pupilR.position.set(-0.08, 0.45, 0.205); group.add(pupilR);

                const noseGeo = getGeo('teddy_nose', () => new THREE.SphereGeometry(0.032, 8, 8));
                const nose = new THREE.Mesh(noseGeo, blackMat); nose.position.set(0, 0.39, 0.235); group.add(nose);
                break;
            }

            case CollectibleType.SCARF: {
                const knitTex = getCollectibleTextures('scarf_knit');
                const matScarf = getMat('scarf_mat', () => new THREE.MeshStandardMaterial({ map: knitTex.map, bumpMap: knitTex.bump, bumpScale: 0.035, roughness: 0.92 }));
                const scarfLoop = new THREE.Mesh(getGeo('scarf_loop', () => new THREE.TorusGeometry(0.22, 0.07, 10, 22)), matScarf);
                scarfLoop.rotation.x = Math.PI / 2.4;
                group.add(scarfLoop);

                const tail1 = new THREE.Mesh(getGeo('scarf_tail1', () => new THREE.BoxGeometry(0.14, 0.42, 0.045)), matScarf);
                tail1.position.set(0.12, -0.22, 0.14);
                tail1.rotation.set(0.18, 0.15, -0.14);
                group.add(tail1);

                const tail2 = new THREE.Mesh(getGeo('scarf_tail2', () => new THREE.BoxGeometry(0.13, 0.34, 0.045)), matScarf);
                tail2.position.set(-0.08, -0.18, 0.16);
                tail2.rotation.set(0.24, -0.12, 0.18);
                group.add(tail2);
                break;
            }

            default: {
                const placeholder = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial({ color: 0xff00ff }));
                group.add(placeholder);
                break;
            }
        }

        // Batch all static collectible meshes sharing identical material into 1 draw call per material
        // (Collectibles rotate/bob as a single root group, so merging leaves animations 100% intact!)
        group.updateMatrixWorld(true);
        const colBuckets = new Map<THREE.Material, THREE.Mesh[]>();
        group.traverse((obj: any) => {
            if (obj.isMesh && obj.geometry && !Array.isArray(obj.material)) {
                let list = colBuckets.get(obj.material);
                if (!list) {
                    list = [];
                    colBuckets.set(obj.material, list);
                }
                list.push(obj);
            }
        });
        colBuckets.forEach((meshes, mat) => {
            if (meshes.length < 2) return;
            const geos: THREE.BufferGeometry[] = [];
            const valid: THREE.Mesh[] = [];
            for (let i = 0; i < meshes.length; i++) {
                const m = meshes[i];
                if (!m.geometry.attributes?.position) continue;
                const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
                for (const attrName in g.attributes) {
                    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
                        g.deleteAttribute(attrName);
                    }
                }
                g.morphAttributes = {};
                if (!g.attributes.normal) g.computeVertexNormals();
                if (!g.attributes.uv) {
                    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
                }
                g.applyMatrix4(m.matrixWorld);
                geos.push(g);
                valid.push(m);
            }
            if (geos.length < 2) {
                for (let i = 0; i < geos.length; i++) geos[i].dispose();
                return;
            }
            const merged = BufferGeometryUtils.mergeGeometries(geos, false);
            for (let i = 0; i < geos.length; i++) geos[i].dispose();
            if (merged) {
                merged.userData.isSharedAsset = true;
                for (let i = 0; i < valid.length; i++) valid[i].parent?.remove(valid[i]);
                group.add(new THREE.Mesh(merged, mat));
            }
        });

        // --- FAKE GLOW (Optimized lighting that surrounds all objects) ---
        const glowMat = getMat('collectible_glow_mat', () => new THREE.SpriteMaterial({
            map: getSharedGlowTexture(),
            color: 0xffcc00, // Gold yellow color for items
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            opacity: 0.6 // Adjust how strongly it should "shine" in the surroundings
        }));

        const fakeGlow = new THREE.Sprite(glowMat);
        fakeGlow.scale.set(1.5, 1.5, 1.5); // Make the glow large enough to surround the object
        fakeGlow.position.set(0, 0.2, 0);
        fakeGlow.name = 'collectibleGlow';
        group.add(fakeGlow);

        // Save the finished hierarchy in our prefab cache
        prefabCache[type] = group;

        // Return a clone even the first time so we protect our master prefab
        const initialClone = group.clone();
        initialClone.userData = { type };
        return initialClone;
    }
};
