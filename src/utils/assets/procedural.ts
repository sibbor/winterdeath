import * as THREE from 'three';

// --- CONFIGURATION ---
const getTextureQuality = (): number => {
    try {
        const saved = localStorage.getItem('winterDeathSave_v1');
        if (saved) {
            const parsed = JSON.parse(saved);
            return parsed.graphics?.textureQuality ?? 1.0;
        }
    } catch (e) { /* Fallback to default */ }
    return 1.0;
};

const QUALITY = getTextureQuality();

// --- PERSISTENT CACHE ---
// Singleton storage to prevent redundant CPU drawing and VRAM duplication
let cachedTextures: Record<string, THREE.CanvasTexture> | null = null;

/**
 * Procedural Texture System
 * Generates and caches textures using Canvas2D.
 */
export const createProceduralDiffuse = () => {
    // Return existing textures if already generated
    if (cachedTextures) return cachedTextures;

    /**
     * Internal helper to create a CanvasTexture from a drawing function
     */
    const draw = (w: number, h: number, fn: (ctx: CanvasRenderingContext2D, scale: number) => void) => {
        const sw = Math.floor(w * QUALITY);
        const sh = Math.floor(h * QUALITY);
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d', { alpha: false })!; // Om inte alfakanal behövs explicit, säg det för prestanda.

        fn(ctx, QUALITY);

        const texture = new THREE.CanvasTexture(canvas);
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;

        // [VINTERDÖD FIX] ZERO-CPU OVERHEAD.
        // Stänger av uppdateringen av texturens UV-matris varje frame. 
        // Detta är ett måste för CanvasTextures som appliceras på tusentals träd/mark-objekt.
        texture.matrixAutoUpdate = false;

        return texture;
    };

    /**
     * Internal helper för texturer med Alfa-kanal.
     */
    const drawAlpha = (w: number, h: number, fn: (ctx: CanvasRenderingContext2D, scale: number) => void) => {
        const sw = Math.floor(w * QUALITY);
        const sh = Math.floor(h * QUALITY);
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d')!;

        fn(ctx, QUALITY);

        const texture = new THREE.CanvasTexture(canvas);
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.matrixAutoUpdate = false;

        return texture;
    };

    // --- GENERATORS ---

    const gravel = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#1a1a1a'; ctx.fillRect(0, 0, w, h);
        const count = Math.floor(10000 * s * s);
        for (let i = 0; i < count; i++) {
            ctx.fillStyle = Math.random() > 0.5 ? '#252525' : '#0e0e0e';
            ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
        }
    });

    const stone = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#4a4a4a'; ctx.fillRect(0, 0, w, h);
        const count = Math.floor(80 * s);
        for (let i = 0; i < count; i++) {
            const px = Math.random() * w; const py = Math.random() * h;
            const size = (60 + Math.random() * 60) * s;
            const r = (20 + Math.random() * 20) * s;
            ctx.beginPath();
            ctx.fillStyle = Math.random() > 0.5 ? '#6e6e6e' : '#5c5c5c';
            ctx.moveTo(px + size / 2, py);
            const numVerts = 5 + Math.floor(Math.random() * 4);
            for (let j = 0; j < numVerts; j++) {
                const angle = (j / numVerts) * Math.PI * 2;
                const dist = size * 0.5 + (Math.random() - 0.5) * r;
                ctx.lineTo(px + Math.cos(angle) * dist, py + Math.sin(angle) * dist);
            }
            ctx.fill();
        }
    });

    const pineBranch = drawAlpha(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        const needleColors = ['#1a261a', '#263326', '#0d1a0d', '#1f2e1f'];
        const center = w / 2;
        const needleCount = 2000 * s * s;

        for (let i = 0; i < needleCount; i++) {
            const y = Math.random() * (h - 12 * s) + 12 * s;
            const progress = y / h;
            const maxW = (220 * s) * Math.pow(progress, 0.6);

            const side = Math.random() > 0.5 ? 1 : -1;
            const len = (10 * s) + Math.random() * maxW;

            const startX = center + (side * 4 * s);
            const endX = center + (side * len);
            const droop = (len / (200 * s)) * (40 * s);
            const endY = y + (10 * s) + Math.random() * (10 * s) + droop;

            ctx.strokeStyle = needleColors[Math.floor(Math.random() * needleColors.length)];
            ctx.lineWidth = (2 * s) + Math.random() * (2 * s);
            ctx.lineCap = 'round';
            ctx.globalAlpha = 0.9;

            ctx.beginPath();
            ctx.moveTo(startX, y);
            ctx.quadraticCurveTo(startX + (side * len * 0.4), y - (5 * s), endX, endY);
            ctx.stroke();
        }

        ctx.strokeStyle = '#3e2723';
        ctx.lineWidth = 12 * s;
        ctx.beginPath();
        ctx.moveTo(center, h);
        ctx.lineTo(center, 10 * s);
        ctx.stroke();

        ctx.fillStyle = '#f0f8ff';
        ctx.globalAlpha = 1.0;

        for (let i = 0; i < 40; i++) {
            const y = Math.random() * (h * 0.9);
            const widthAtY = (200 * s) * Math.pow(y / h, 0.6);
            const x = center + (Math.random() - 0.5) * 2 * widthAtY;

            if (Math.abs(x - center) < widthAtY) {
                const size = (15 * s) + Math.random() * (25 * s);
                ctx.beginPath();
                ctx.ellipse(x, y, size, size * 0.6, Math.random() * 0.5, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        const dustCount = 300 * s * s;
        for (let i = 0; i < dustCount; i++) {
            const x = Math.random() * w;
            const y = Math.random() * h;
            if (Math.abs(x - center) < (200 * s) * (y / h)) {
                ctx.globalAlpha = 0.6 + Math.random() * 0.4;
                ctx.beginPath();
                ctx.arc(x, y, (2 * s) + Math.random() * (3 * s), 0, Math.PI * 2);
                ctx.fill();
            }
        }
    });

    const bark = draw(512, 1024, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#2b2622';
        ctx.fillRect(0, 0, w, h);

        const ridgeCount = 200 * s * s;
        for (let i = 0; i < ridgeCount; i++) {
            ctx.fillStyle = Math.random() > 0.5 ? '#1a1512' : '#3e3630';
            const x = Math.random() * w;
            const rw = (4 * s) + Math.random() * (8 * s);
            const rh = (50 * s) + Math.random() * (200 * s);
            const y = Math.random() * h;
            ctx.fillRect(x, y, rw, rh);
        }

        const mossGrad = ctx.createLinearGradient(0, h, 0, h * 0.4);
        mossGrad.addColorStop(0, 'rgba(60, 100, 40, 0.9)');
        mossGrad.addColorStop(0.6, 'rgba(80, 120, 50, 0.4)');
        mossGrad.addColorStop(1, 'rgba(80, 120, 50, 0)');
        ctx.fillStyle = mossGrad;
        ctx.fillRect(0, 0, w, h);

        const snowCreviceCount = 300 * s * s;
        for (let i = 0; i < snowCreviceCount; i++) {
            const x = Math.random() * w;
            const y = Math.random() * h;
            ctx.fillStyle = 'rgba(240, 248, 255, 0.7)';
            ctx.fillRect(x, y, (1 * s) + Math.random() * (2 * s), (5 * s) + Math.random() * (10 * s));
        }
    });

    const map = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#dcd0b0'; ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#c0b090'; ctx.lineWidth = 1;
        const grid = 32 * s;
        for (let i = 0; i <= w; i += grid) {
            ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke();
        }
        ctx.strokeStyle = '#880000'; ctx.lineWidth = 4 * s;
        ctx.beginPath(); ctx.moveTo(300 * s, 100 * s); ctx.lineTo(340 * s, 140 * s); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(340 * s, 100 * s); ctx.lineTo(300 * s, 140 * s); ctx.stroke();
    });

    const dirt = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#3d2b1f'; ctx.fillRect(0, 0, w, h);
        const count = Math.floor(20000 * s * s);
        for (let i = 0; i < count; i++) {
            const size = (1 + Math.random()) * s;
            ctx.fillStyle = Math.random() > 0.5 ? '#2d1f16' : '#4d3b2a';
            ctx.fillRect(Math.random() * w, Math.random() * h, size, size);
        }
    });

    const snow = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#dde6f0'; ctx.fillRect(0, 0, w, h);

        // Wind-swept snowdrifts and subtle shadow troughs for organic winter depth
        const driftCount = Math.floor(45 * s);
        for (let i = 0; i < driftCount; i++) {
            const x = Math.random() * w;
            const y = Math.random() * h;
            const rx = (45 + Math.random() * 95) * s;
            const ry = (16 + Math.random() * 36) * s;
            const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
            if (Math.random() > 0.45) {
                g.addColorStop(0, 'rgba(165, 185, 210, 0.28)');
                g.addColorStop(1, 'rgba(165, 185, 210, 0)');
            } else {
                g.addColorStop(0, 'rgba(248, 252, 255, 0.35)');
                g.addColorStop(1, 'rgba(248, 252, 255, 0)');
            }
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(0.35 + (Math.random() - 0.5) * 0.3);
            ctx.scale(1, ry / rx);
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(0, 0, rx, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        // Fine snow grain & subtle gritty winter slush speckles
        const count = Math.floor(14000 * s * s);
        for (let i = 0; i < count; i++) {
            const size = (1 + Math.random() * 2.2) * s;
            const r = Math.random();
            ctx.fillStyle = r > 0.82
                ? `rgba(115, 130, 150, ${0.14 + Math.random() * 0.16})`
                : `rgba(255, 255, 255, ${0.15 + Math.random() * 0.25})`;
            ctx.fillRect(Math.random() * w, Math.random() * h, size, size);
        }
    });

    const frostAlpha = drawAlpha(256, 256, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        const grid = ctx.createLinearGradient(0, 0, w, 0);
        grid.addColorStop(0.0, 'rgba(255,255,255,1.0)');
        grid.addColorStop(0.35, 'rgba(255,255,255,0.4)');
        grid.addColorStop(0.5, 'rgba(255,255,255,0.0)');
        grid.addColorStop(0.65, 'rgba(255,255,255,0.4)');
        grid.addColorStop(1.0, 'rgba(255,255,255,1.0)');
        ctx.fillStyle = grid; ctx.fillRect(0, 0, w, h);
        const noiseCount = Math.floor(8000 * s * s);
        for (let i = 0; i < noiseCount; i++) {
            const x = Math.random() * w; const y = Math.random() * h;
            const u = x / w;
            const mask = Math.pow(Math.abs(u - 0.5) * 2, 2.5);
            ctx.fillStyle = `rgba(255, 255, 255, ${Math.random() * 0.7 * mask})`;
            ctx.fillRect(x, y, 1, 1);
        }
    });

    const halo = drawAlpha(256, 256, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
        g.addColorStop(0, 'rgba(255, 255, 240, 1)');
        g.addColorStop(0.2, 'rgba(255, 255, 220, 0.3)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    });

    const containerMetal = draw(128, 128, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#888888'; ctx.lineWidth = 12 * s;
        const grid = 32 * s;
        for (let i = 0; i <= w; i += grid) {
            ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke();
        }
    });

    const wood = draw(256, 256, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#5e3723'; ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#3d2417'; ctx.lineWidth = 2 * s;
        for (let i = 0; i < 40 * s; i++) {
            const y = Math.random() * h;
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y + (Math.random() - 0.5) * 20 * s); ctx.stroke();
        }
    });

    const treeRings = draw(256, 256, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#bc8f8f'; ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#8b4513'; ctx.lineWidth = 1;
        for (let i = 0; i < 20 * s; i++) {
            ctx.beginPath(); ctx.arc(w / 2, h / 2, (i * 6 + Math.random() * 2) * s, 0, Math.PI * 2); ctx.stroke();
        }
    });

    const fenceMesh = drawAlpha(128, 128, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.clearRect(0, 0, w, h); ctx.strokeStyle = '#aaaaaa'; ctx.lineWidth = 3 * s;
        for (let i = 0; i <= w; i += 8 * s) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, h); ctx.stroke(); }
        ctx.lineWidth = 4 * s;
        for (let i = 0; i <= h; i += 32 * s) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(w, i); ctx.stroke(); }
    });

    const asphalt = draw(1024, 1024, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#1b1d22'; ctx.fillRect(0, 0, w, h);

        // Weathered darker wet/oil patches (Dead Nation gritty street feel)
        for (let i = 0; i < 32; i++) {
            const x = Math.random() * w;
            const y = Math.random() * h;
            const r = (45 + Math.random() * 110) * s;
            const g = ctx.createRadialGradient(x, y, 0, x, y, r);
            g.addColorStop(0, Math.random() > 0.5 ? 'rgba(8, 10, 14, 0.45)' : 'rgba(52, 56, 66, 0.24)');
            g.addColorStop(1, 'rgba(0, 0, 0, 0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
        }

        // Aggregate mineral speckle
        const stoneCount = Math.floor(16000 * s * s);
        for (let i = 0; i < stoneCount; i++) {
            const size = (1 + Math.random() * 1.4) * s;
            const shade = 22 + Math.random() * 34;
            ctx.fillStyle = `rgb(${shade}, ${shade + 1}, ${shade + 4})`;
            ctx.fillRect(Math.random() * w, Math.random() * h, size, size);
        }

        // Subtle asphalt cracks
        ctx.strokeStyle = 'rgba(5, 6, 9, 0.65)';
        ctx.lineWidth = 1.5 * s;
        for (let c = 0; c < 14; c++) {
            let cx = Math.random() * w;
            let cy = Math.random() * h;
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            for (let seg = 0; seg < 6; seg++) {
                cx += (Math.random() - 0.5) * 90 * s;
                cy += (Math.random() - 0.5) * 90 * s;
                ctx.lineTo(cx, cy);
            }
            ctx.stroke();
        }
    });

    const footprint = drawAlpha(64, 128, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.ellipse(w / 2, 35 * s, 20 * s, 30 * s, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(w / 2, 90 * s, 15 * s, 22 * s, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 3 * s;
        for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(15 * s, (25 + i * 15) * s); ctx.lineTo(49 * s, (25 + i * 15) * s); ctx.stroke(); }
    });

    const scorchAlpha = drawAlpha(128, 128, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        const cx = w / 2; const cy = h / 2;
        ctx.clearRect(0, 0, w, h);
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, cx);
        g.addColorStop(0, 'rgba(255, 255, 255, 1)');
        g.addColorStop(0.3, 'rgba(255, 255, 255, 0.9)');
        g.addColorStop(0.7, 'rgba(255, 255, 255, 0.3)');
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
    });

    const treeLeaves = drawAlpha(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.clearRect(0, 0, w, h);

        const colors = [
            '#1a2e1a', // Darkest shadow green
            '#2d4c2d', // Medium green
            '#3b5c3b', // Base leaf green
            '#4a6b4a', // Lighter leaf green
            '#223322'  // Deep forest green
        ];

        const leafCount = Math.floor(4000 * s * s);
        for (let i = 0; i < leafCount; i++) {
            const x = Math.random() * w;
            const y = Math.random() * h;
            const size = (4 + Math.random() * 8) * s;
            const angle = Math.random() * Math.PI * 2;

            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(angle);
            ctx.fillStyle = colors[Math.floor(Math.random() * colors.length)];
            ctx.globalAlpha = 0.8 + Math.random() * 0.2;

            // Draw a simple leaf shape (ellipse)
            ctx.beginPath();
            ctx.ellipse(0, 0, size, size * 0.5, 0, 0, Math.PI * 2);
            ctx.fill();

            // Sub-pixel shadow for "grittiness"
            if (Math.random() > 0.7) {
                ctx.fillStyle = 'rgba(0,0,0,0.3)';
                ctx.fillRect(-size * 0.2, -size * 0.2, size * 1.5, 1 * s);
            }

            ctx.restore();
        }
    });

    const planks = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        // Grayscale base (off-white/light gray)
        ctx.fillStyle = '#f0f0f0';
        ctx.fillRect(0, 0, w, h);

        // Draw wood grain running vertically
        ctx.lineCap = 'round';
        for (let i = 0; i < 200 * s; i++) {
            ctx.strokeStyle = Math.random() > 0.5 ? '#ffffff' : '#dcdcdc';
            ctx.lineWidth = (1 + Math.random() * 2) * s;
            ctx.globalAlpha = 0.2 + Math.random() * 0.2;

            const x = Math.random() * w;
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x + (Math.random() - 0.5) * 10 * s, h);
            ctx.stroke();
        }
        ctx.globalAlpha = 1.0;

        // Draw vertical plank seams (plank width is 32 * s, so 16 planks)
        const plankWidth = 32 * s;
        ctx.strokeStyle = '#444444';
        for (let x = 0; x <= w; x += plankWidth) {
            // Main dark line
            ctx.lineWidth = 3 * s;
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
            ctx.stroke();

            // Subtle highlight on one edge to give 3D bevel look
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1 * s;
            ctx.beginPath();
            ctx.moveTo(x + 1.5 * s, 0);
            ctx.lineTo(x + 1.5 * s, h);
            ctx.stroke();

            ctx.strokeStyle = '#444444';
        }
    });

    const planks_bump = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        // Mid gray base
        ctx.fillStyle = '#888888';
        ctx.fillRect(0, 0, w, h);

        // Wood grain height variations (vertical fibers)
        for (let i = 0; i < 300 * s; i++) {
            ctx.fillStyle = Math.random() > 0.5 ? '#777777' : '#999999';
            const size = (1 + Math.random() * 2) * s;
            ctx.fillRect(Math.random() * w, 0, size, h);
        }

        // Deep seams
        const plankWidth = 32 * s;
        for (let x = 0; x <= w; x += plankWidth) {
            // Seam is a groove (black)
            ctx.fillStyle = '#000000';
            ctx.fillRect(x - 2 * s, 0, 4 * s, h);

            // Highlight bevel edge (light gray)
            ctx.fillStyle = '#dddddd';
            ctx.fillRect(x + 2 * s, 0, 1 * s, h);
        }
    });

    const roof_tiles_bump = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#888888';
        ctx.fillRect(0, 0, w, h);

        const tileWidth = 32 * s;
        const tileHeight = 32 * s;

        // Draw tile waves and overlap shadows
        for (let y = 0; y < h; y += tileHeight) {
            for (let x = 0; x < w; x++) {
                // Horizontal sinusoidal wave (s-shape curve of each tile)
                const tx = (x % tileWidth) / tileWidth;
                const wave = Math.sin(tx * Math.PI); // 0 to 1

                // Vertical overlap gradient (tiles get thicker towards the bottom, then drop off)
                for (let ty = 0; ty < tileHeight; ty++) {
                    const py = y + ty;
                    if (py >= h) break;

                    const tyNorm = ty / tileHeight; // 0 to 1
                    const heightVal = Math.floor(
                        100 +
                        wave * 80 +
                        (1.0 - tyNorm) * 50 // Bevel step at the bottom
                    );

                    ctx.fillStyle = `rgb(${heightVal}, ${heightVal}, ${heightVal})`;
                    ctx.fillRect(x, py, 1, 1);
                }
            }
        }

        // Draw dark shadow lines for overlapping steps
        ctx.fillStyle = '#000000';
        for (let y = 0; y <= h; y += tileHeight) {
            ctx.fillRect(0, y - 2 * s, w, 3 * s);
        }

        // Draw dark lines for vertical joints
        for (let y = 0; y < h; y += tileHeight) {
            // Offset columns slightly per row for realistic bond pattern
            const offset = (y / tileHeight) % 2 === 0 ? 0 : tileWidth / 2;
            for (let x = 0; x <= w + tileWidth; x += tileWidth) {
                const px = x + offset;
                ctx.fillStyle = '#333333';
                ctx.fillRect(px - 1 * s, y, 2 * s, tileHeight);
            }
        }
    });

    const sand = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#b59970'; ctx.fillRect(0, 0, w, h);
        const count = Math.floor(12000 * s * s);
        for (let i = 0; i < count; i++) {
            ctx.fillStyle = Math.random() > 0.5 ? '#a38458' : '#c4aa83';
            ctx.fillRect(Math.random() * w, Math.random() * h, 1, 1);
        }
    });

    const sand_bump = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#888888'; ctx.fillRect(0, 0, w, h);
        const count = Math.floor(12000 * s * s);
        for (let i = 0; i < count; i++) {
            const val = Math.random() > 0.5 ? '#777777' : '#999999';
            ctx.fillStyle = val;
            ctx.fillRect(Math.random() * w, Math.random() * h, 2, 2);
        }
    });

    // Final cache population
    cachedTextures = { gravel, stone, pineBranch, pine: pineBranch, bark, map, dirt, snow, frostAlpha, halo, containerMetal, wood, treeRings, fenceMesh, asphalt, footprint, scorchAlpha, treeLeaves, planks, planks_bump, roof_tiles_bump, sand, sand_bump };

    return cachedTextures;
};

/**
 * TextureReady Semaphore
 * Ensures all procedural textures are fully generated and committed.
 */
let _isTexturesReady = false;

export const warmupProceduralTextures = async (): Promise<boolean> => {
    if (_isTexturesReady) return true;

    // Trigger generation (Synchronous CPU drawing)
    createProceduralDiffuse();

    // Small delay to allow browser/GPU handshake if needed
    await new Promise(resolve => setTimeout(resolve, 0));

    _isTexturesReady = true;
    return true;
};

export const isProceduralTexturesReady = () => _isTexturesReady;

/**
 * Disposes of cached textures to free GPU memory
 */
export const disposeProceduralTextures = () => {
    if (!cachedTextures) return;
    const vals = Object.values(cachedTextures);
    for (let i = 0; i < vals.length; i++) vals[i].dispose();
    cachedTextures = null;
    _isTexturesReady = false;
};