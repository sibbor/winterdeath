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

    /**
     * Toroidal 3x3 wrap helper: draws shapes seamlessly across canvas edges (zero visible tile seams!).
     * Only executes extra edge copies when the bounding radius actually crosses a border.
     */
    const forWrapped = (w: number, h: number, x: number, y: number, margin: number, fn: (wx: number, wy: number) => void) => {
        fn(x, y);
        const nearL = x < margin;
        const nearR = x > w - margin;
        const nearT = y < margin;
        const nearB = y > h - margin;
        if (nearL) fn(x + w, y);
        if (nearR) fn(x - w, y);
        if (nearT) fn(x, y + h);
        if (nearB) fn(x, y - h);
        if (nearL && nearT) fn(x + w, y + h);
        if (nearR && nearT) fn(x - w, y + h);
        if (nearL && nearB) fn(x + w, y - h);
        if (nearR && nearB) fn(x - w, y - h);
    };

    // --- GENERATORS ---

    const gravel = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#2c2f33'; ctx.fillRect(0, 0, w, h);

        // Soft macro soil/moisture mottling underneath gravel (seamless)
        for (let i = 0; i < 28; i++) {
            const x = Math.random() * w; const y = Math.random() * h;
            const r = (45 + Math.random() * 75) * s;
            const col = Math.random() > 0.5 ? 'rgba(18, 20, 24, 0.32)' : 'rgba(72, 76, 82, 0.22)';
            forWrapped(w, h, x, y, r, (wx, wy) => {
                const g = ctx.createRadialGradient(wx, wy, 0, wx, wy, r);
                g.addColorStop(0, col);
                g.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(wx, wy, r, 0, Math.PI * 2);
                ctx.fill();
            });
        }

        // Layered multi-scale crushed Nordic pebbles (readable from 45m top-down!)
        const pebbleColors = ['#1b1e22', '#3a3f45', '#52575e', '#686c70', '#44413c', '#82878c'];
        const pebbleCount = Math.floor(3400 * s * s);
        for (let i = 0; i < pebbleCount; i++) {
            const x = Math.random() * w; const y = Math.random() * h;
            const rx = (1.6 + Math.random() * 4.2) * s;
            const ry = rx * (0.55 + Math.random() * 0.45);
            const rot = Math.random() * Math.PI;
            const col = pebbleColors[Math.floor(Math.random() * pebbleColors.length)];
            forWrapped(w, h, x, y, rx + 2, (wx, wy) => {
                ctx.fillStyle = col;
                ctx.beginPath();
                ctx.ellipse(wx, wy, rx, ry, rot, 0, Math.PI * 2);
                ctx.fill();
            });
        }

        // Subtle quartz glints & frost dust in crevices
        const dustCount = Math.floor(1800 * s * s);
        for (let i = 0; i < dustCount; i++) {
            ctx.fillStyle = Math.random() > 0.65 ? 'rgba(215, 226, 238, 0.26)' : 'rgba(12, 14, 16, 0.35)';
            const sz = (1 + Math.random() * 1.6) * s;
            ctx.fillRect(Math.random() * w, Math.random() * h, sz, sz);
        }
    });

    const stone = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#3b4046'; ctx.fillRect(0, 0, w, h);

        // Seamless stratified Nordic granite facets with dark crevices & weathered highlights
        const count = Math.floor(75 * s);
        for (let i = 0; i < count; i++) {
            const px = Math.random() * w; const py = Math.random() * h;
            const size = (48 + Math.random() * 76) * s;
            const r = (16 + Math.random() * 22) * s;
            const numVerts = 5 + Math.floor(Math.random() * 4);
            const offsets: { x: number; y: number }[] = [];
            for (let j = 0; j < numVerts; j++) {
                const angle = (j / numVerts) * Math.PI * 2;
                const dist = size * 0.5 + (Math.random() - 0.5) * r;
                offsets.push({ x: Math.cos(angle) * dist, y: Math.sin(angle) * dist });
            }
            const tone = 74 + Math.floor(Math.random() * 44);
            const fillCol = `rgb(${tone}, ${tone + 3}, ${tone + 7})`;
            const edgeCol = `rgba(${tone + 38}, ${tone + 42}, ${tone + 48}, 0.45)`;

            forWrapped(w, h, px, py, size * 0.8, (wx, wy) => {
                ctx.beginPath();
                ctx.moveTo(wx + offsets[0].x, wy + offsets[0].y);
                for (let j = 1; j < numVerts; j++) ctx.lineTo(wx + offsets[j].x, wy + offsets[j].y);
                ctx.closePath();
                ctx.fillStyle = fillCol;
                ctx.fill();
                ctx.strokeStyle = 'rgba(16, 19, 22, 0.55)';
                ctx.lineWidth = 2.2 * s;
                ctx.stroke();

                // Crisp upper-edge weathered highlight
                ctx.beginPath();
                ctx.moveTo(wx + offsets[0].x, wy + offsets[0].y);
                ctx.lineTo(wx + offsets[1].x, wy + offsets[1].y);
                ctx.strokeStyle = edgeCol;
                ctx.lineWidth = 1.5 * s;
                ctx.stroke();
            });
        }

        // Fine rock fractures & frost-dusted crevices
        ctx.lineCap = 'round';
        for (let c = 0; c < 18; c++) {
            let cx = Math.random() * w; let cy = Math.random() * h;
            const pts = [{ x: cx, y: cy }];
            for (let seg = 0; seg < 5; seg++) {
                cx += (Math.random() - 0.5) * 75 * s;
                cy += (Math.random() - 0.5) * 75 * s;
                pts.push({ x: cx, y: cy });
            }
            ctx.strokeStyle = 'rgba(12, 15, 18, 0.65)';
            ctx.lineWidth = 1.8 * s;
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
            ctx.stroke();
        }
        for (let i = 0; i < Math.floor(2400 * s * s); i++) {
            ctx.fillStyle = Math.random() > 0.7 ? 'rgba(215, 228, 240, 0.18)' : 'rgba(18, 20, 24, 0.22)';
            ctx.fillRect(Math.random() * w, Math.random() * h, 2 * s, 2 * s);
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
        ctx.fillStyle = '#433226'; ctx.fillRect(0, 0, w, h);

        // Seamless damp mud & frozen clay mottling
        for (let i = 0; i < 36; i++) {
            const x = Math.random() * w; const y = Math.random() * h;
            const r = (36 + Math.random() * 78) * s;
            const col = Math.random() > 0.45 ? 'rgba(32, 22, 15, 0.38)' : 'rgba(92, 72, 54, 0.26)';
            forWrapped(w, h, x, y, r, (wx, wy) => {
                const g = ctx.createRadialGradient(wx, wy, 0, wx, wy, r);
                g.addColorStop(0, col);
                g.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(wx, wy, r, 0, Math.PI * 2);
                ctx.fill();
            });
        }

        // Clumps, small stones & frosted dirt flecks
        const clodColors = ['#291d14', '#564132', '#695342', '#3a2b20', '#706860'];
        for (let i = 0; i < Math.floor(2600 * s * s); i++) {
            const x = Math.random() * w; const y = Math.random() * h;
            const rx = (1.4 + Math.random() * 3.6) * s;
            const ry = rx * (0.55 + Math.random() * 0.45);
            const col = clodColors[Math.floor(Math.random() * clodColors.length)];
            forWrapped(w, h, x, y, rx + 1, (wx, wy) => {
                ctx.fillStyle = col;
                ctx.beginPath();
                ctx.ellipse(wx, wy, rx, ry, Math.random() * Math.PI, 0, Math.PI * 2);
                ctx.fill();
            });
        }

        // Subtle winter frost dust in soil hollows
        for (let i = 0; i < Math.floor(1400 * s * s); i++) {
            ctx.fillStyle = 'rgba(215, 226, 238, 0.16)';
            const sz = (1 + Math.random() * 1.8) * s;
            ctx.fillRect(Math.random() * w, Math.random() * h, sz, sz);
        }
    });

    const snow = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#dce6f2'; ctx.fillRect(0, 0, w, h);

        // 100% Seamless (toroidal 3x3 wrapped) wind-swept snowdrifts & cold shadow troughs
        const driftCount = Math.floor(52 * s);
        for (let i = 0; i < driftCount; i++) {
            const x = Math.random() * w;
            const y = Math.random() * h;
            const rx = (48 + Math.random() * 96) * s;
            const ry = (18 + Math.random() * 42) * s;
            const angle = 0.32 + (Math.random() - 0.5) * 0.35;
            const isShadow = Math.random() > 0.46;

            forWrapped(w, h, x, y, rx, (wx, wy) => {
                ctx.save();
                ctx.translate(wx, wy);
                ctx.rotate(angle);
                ctx.scale(1, ry / rx);
                const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
                if (isShadow) {
                    g.addColorStop(0, 'rgba(150, 174, 205, 0.24)');
                    g.addColorStop(0.6, 'rgba(165, 186, 212, 0.10)');
                    g.addColorStop(1, 'rgba(165, 185, 210, 0)');
                } else {
                    g.addColorStop(0, 'rgba(250, 253, 255, 0.34)');
                    g.addColorStop(0.6, 'rgba(244, 249, 255, 0.14)');
                    g.addColorStop(1, 'rgba(248, 252, 255, 0)');
                }
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(0, 0, rx, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            });
        }

        // Fine snow grain & subtle crisp winter crystal speckles
        const count = Math.floor(14000 * s * s);
        for (let i = 0; i < count; i++) {
            const size = (1 + Math.random() * 2.0) * s;
            const r = Math.random();
            ctx.fillStyle = r > 0.84
                ? `rgba(128, 148, 172, ${0.12 + Math.random() * 0.14})`
                : `rgba(255, 255, 255, ${0.14 + Math.random() * 0.24})`;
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

    const containerMetal = draw(256, 256, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#c8ccd0'; ctx.fillRect(0, 0, w, h);

        // Authentic 3D-shaded corrugated ribs (bevel highlight + deep shadow trough)
        const ribW = 32 * s;
        for (let x = 0; x < w; x += ribW) {
            const grad = ctx.createLinearGradient(x, 0, x + ribW, 0);
            grad.addColorStop(0.0, '#6a7076');
            grad.addColorStop(0.18, '#dcdfe2');
            grad.addColorStop(0.55, '#b6bcc2');
            grad.addColorStop(0.82, '#5e646a');
            grad.addColorStop(1.0, '#6a7076');
            ctx.fillStyle = grad;
            ctx.fillRect(x, 0, ribW, h);
        }

        // Horizontal panel weld seams
        ctx.fillStyle = 'rgba(28, 30, 34, 0.35)';
        ctx.fillRect(0, h * 0.5 - 1.5 * s, w, 3 * s);

        // Gritty vertical rust drips & industrial grime streaks
        for (let i = 0; i < 42; i++) {
            const rx = Math.random() * w;
            const ry = Math.random() * h;
            const rw = (3 + Math.random() * 14) * s;
            const rh = (16 + Math.random() * 68) * s;
            ctx.fillStyle = Math.random() > 0.45
                ? `rgba(115, 52, 24, ${0.18 + Math.random() * 0.24})`
                : `rgba(38, 40, 44, ${0.14 + Math.random() * 0.18})`;
            ctx.fillRect(rx, ry, rw, rh);
        }

        // Subtle scratched paint flecks
        for (let i = 0; i < 160; i++) {
            ctx.fillStyle = 'rgba(240, 244, 248, 0.22)';
            ctx.fillRect(Math.random() * w, Math.random() * h, (4 + Math.random() * 12) * s, 1.2 * s);
        }
    });

    const concrete = draw(512, 512, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        ctx.fillStyle = '#7c8085'; ctx.fillRect(0, 0, w, h);

        // Seamless weathered moisture & concrete blotches
        for (let i = 0; i < 34; i++) {
            const x = Math.random() * w; const y = Math.random() * h;
            const r = (40 + Math.random() * 90) * s;
            const col = Math.random() > 0.5 ? 'rgba(42, 46, 50, 0.28)' : 'rgba(162, 168, 174, 0.22)';
            forWrapped(w, h, x, y, r, (wx, wy) => {
                const g = ctx.createRadialGradient(wx, wy, 0, wx, wy, r);
                g.addColorStop(0, col);
                g.addColorStop(1, 'rgba(0,0,0,0)');
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(wx, wy, r, 0, Math.PI * 2);
                ctx.fill();
            });
        }

        // Formwork panel seams & tie-rod holes
        const panel = 128 * s;
        ctx.strokeStyle = 'rgba(30, 34, 38, 0.32)';
        ctx.lineWidth = 2 * s;
        for (let y = 0; y <= h; y += panel) {
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
        }
        for (let x = 0; x <= w; x += panel * 2) {
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
        }

        // Fine concrete aggregate & surface pores
        for (let i = 0; i < Math.floor(6500 * s * s); i++) {
            const v = 90 + Math.floor(Math.random() * 65);
            ctx.fillStyle = `rgba(${v}, ${v + 2}, ${v + 4}, 0.26)`;
            ctx.fillRect(Math.random() * w, Math.random() * h, 2 * s, 2 * s);
        }
    });

    const bloodPool = drawAlpha(256, 256, (ctx, s) => {
        const w = ctx.canvas.width; const h = ctx.canvas.height;
        const cx = w * 0.5; const cy = h * 0.5;
        ctx.clearRect(0, 0, w, h);

        // Organic irregular dark-crimson puddle silhouette (layered offset lobes)
        let seed = 9012;
        const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

        for (let i = 0; i < 14; i++) {
            const ang = (i / 14) * Math.PI * 2 + (rand() - 0.5) * 0.35;
            const dist = (8 + rand() * 34) * s;
            const rx = (28 + rand() * 34) * s;
            const ry = (22 + rand() * 30) * s;
            const lx = cx + Math.cos(ang) * dist;
            const ly = cy + Math.sin(ang) * dist;
            const g = ctx.createRadialGradient(lx, ly, rx * 0.12, lx, ly, rx);
            g.addColorStop(0.0, 'rgba(95, 6, 8, 0.94)');
            g.addColorStop(0.68, 'rgba(138, 12, 16, 0.86)');
            g.addColorStop(0.92, 'rgba(110, 10, 14, 0.42)');
            g.addColorStop(1.0, 'rgba(90, 8, 10, 0.0)');
            ctx.save();
            ctx.translate(lx, ly);
            ctx.rotate(ang);
            ctx.scale(1, ry / rx);
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(0, 0, rx, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
        }

        // Deep coagulated center core
        const core = ctx.createRadialGradient(cx, cy, 2, cx, cy, 52 * s);
        core.addColorStop(0.0, 'rgba(58, 3, 5, 0.96)');
        core.addColorStop(0.6, 'rgba(98, 7, 10, 0.72)');
        core.addColorStop(1.0, 'rgba(98, 7, 10, 0.0)');
        ctx.fillStyle = core;
        ctx.beginPath();
        ctx.arc(cx, cy, 52 * s, 0, Math.PI * 2);
        ctx.fill();

        // Outer organic droplets & micro-spatter around the pool edge
        for (let d = 0; d < 28; d++) {
            const a = rand() * Math.PI * 2;
            const r = (58 + rand() * 54) * s;
            const dr = (1.8 + rand() * 5.2) * s;
            ctx.fillStyle = `rgba(128, 10, 14, ${0.55 + rand() * 0.35})`;
            ctx.beginPath();
            ctx.ellipse(cx + Math.cos(a) * r, cy + Math.sin(a) * r, dr * 1.25, dr * 0.8, a, 0, Math.PI * 2);
            ctx.fill();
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
        ctx.fillStyle = '#24272d'; ctx.fillRect(0, 0, w, h);

        // Seamless weathered darker wet/oil patches & lighter worn tire paths
        for (let i = 0; i < 38; i++) {
            const x = Math.random() * w;
            const y = Math.random() * h;
            const r = (48 + Math.random() * 115) * s;
            const col = Math.random() > 0.45 ? 'rgba(10, 12, 16, 0.42)' : 'rgba(66, 72, 84, 0.24)';
            forWrapped(w, h, x, y, r, (wx, wy) => {
                const g = ctx.createRadialGradient(wx, wy, 0, wx, wy, r);
                g.addColorStop(0, col);
                g.addColorStop(1, 'rgba(0, 0, 0, 0)');
                ctx.fillStyle = g;
                ctx.beginPath();
                ctx.arc(wx, wy, r, 0, Math.PI * 2);
                ctx.fill();
            });
        }

        // Aggregate mineral speckle
        const stoneCount = Math.floor(18000 * s * s);
        for (let i = 0; i < stoneCount; i++) {
            const size = (1 + Math.random() * 1.5) * s;
            const shade = 28 + Math.random() * 44;
            ctx.fillStyle = `rgb(${shade}, ${shade + 1}, ${shade + 5})`;
            ctx.fillRect(Math.random() * w, Math.random() * h, size, size);
        }

        // Seamless frost-heaved asphalt cracks
        ctx.strokeStyle = 'rgba(6, 7, 10, 0.70)';
        ctx.lineWidth = 1.6 * s;
        for (let c = 0; c < 16; c++) {
            let cx = Math.random() * w;
            let cy = Math.random() * h;
            const pts = [{ x: cx, y: cy }];
            for (let seg = 0; seg < 6; seg++) {
                cx += (Math.random() - 0.5) * 85 * s;
                cy += (Math.random() - 0.5) * 85 * s;
                pts.push({ x: cx, y: cy });
            }
            forWrapped(w, h, pts[0].x, pts[0].y, 180 * s, (wx, wy) => {
                const dx = wx - pts[0].x;
                const dy = wy - pts[0].y;
                ctx.beginPath();
                ctx.moveTo(pts[0].x + dx, pts[0].y + dy);
                for (let seg = 1; seg < pts.length; seg++) ctx.lineTo(pts[seg].x + dx, pts[seg].y + dy);
                ctx.stroke();
            });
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
    cachedTextures = { gravel, stone, pineBranch, pine: pineBranch, bark, map, dirt, snow, frostAlpha, halo, containerMetal, concrete, bloodPool, wood, treeRings, fenceMesh, asphalt, footprint, scorchAlpha, treeLeaves, planks, planks_bump, roof_tiles_bump, sand, sand_bump };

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