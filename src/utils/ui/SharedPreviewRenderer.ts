import * as THREE from 'three';

/**
 * SharedPreviewRenderer — Single Offscreen WebGLRenderer for ALL UI 3D Previews
 * (WeaponPreview, EnemyPreview, PoiPreview, CollectiblePreview).
 *
 * Eliminates the 15-30+ simultaneous WebGL contexts and idle rAF loops that previously
 * choked browsers and mobile GPUs when opening Armory or Adventure Log.
 *
 * Cards render onto lightweight 2D <canvas> elements via fast GPU->2D blit (drawImage),
 * staying at 0% GPU/CPU when idle and only animating live while hovered or dragged.
 */
class SharedPreviewRendererImpl {
    private renderer: THREE.WebGLRenderer | null = null;
    private pmremRenderTarget: THREE.WebGLRenderTarget | null = null;
    private pmremEnvMap: THREE.Texture | null = null;
    private curW = 0;
    private curH = 0;
    private curDpr = 1;

    private ensureRenderer(): THREE.WebGLRenderer | null {
        if (typeof document === 'undefined') return null;
        if (this.renderer) return this.renderer;

        const renderer = new THREE.WebGLRenderer({
            alpha: true,
            antialias: true,
            powerPreference: 'low-power',
            preserveDrawingBuffer: false
        });
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.28;
        renderer.domElement.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            this.dispose();
        }, false);
        this.renderer = renderer;
        return renderer;
    }

    public dispose(): void {
        if (this.pmremRenderTarget) {
            this.pmremRenderTarget.dispose();
            this.pmremRenderTarget = null;
        }
        this.pmremEnvMap = null;
        if (this.renderer) {
            this.renderer.dispose();
            this.renderer = null;
        }
        this.curW = 0;
        this.curH = 0;
    }

    /**
     * Returns a cached PMREM environment map built once on the shared WebGL context
     * (used by CollectiblePreview for metallic/glossy reflections).
     */
    public getPmremEnvMap(): THREE.Texture | null {
        const renderer = this.ensureRenderer();
        if (!renderer) return null;
        if (this.pmremEnvMap) return this.pmremEnvMap;

        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 64;
        const ctx = canvas.getContext('2d');
        if (ctx) {
            const g = ctx.createLinearGradient(0, 0, 0, 64);
            g.addColorStop(0.0, '#1e3554');
            g.addColorStop(0.45, '#6a82a4');
            g.addColorStop(0.55, '#2b2420');
            g.addColorStop(1.0, '#0c0d10');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 128, 64);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(16, 10, 26, 8);
            ctx.fillStyle = '#b4d6ff';
            ctx.fillRect(84, 14, 22, 6);
        }
        const raw = new THREE.CanvasTexture(canvas);
        raw.mapping = THREE.EquirectangularReflectionMapping;
        raw.colorSpace = THREE.SRGBColorSpace;
        const pmrem = new THREE.PMREMGenerator(renderer);
        pmrem.compileEquirectangularShader();
        const rt = pmrem.fromEquirectangular(raw);
        raw.dispose();
        pmrem.dispose();
        this.pmremRenderTarget = rt;
        this.pmremEnvMap = rt.texture;
        return this.pmremEnvMap;
    }

    /**
     * Renders `scene` from `camera` on the single shared WebGL context and blits it
     * directly into `targetCanvas` (a lightweight 2D canvas owned by the card).
     */
    public renderToCanvas(
        scene: THREE.Scene,
        camera: THREE.PerspectiveCamera,
        targetCanvas: HTMLCanvasElement,
        width: number,
        height: number,
        toneMappingExposure = 1.28
    ): void {
        const renderer = this.ensureRenderer();
        if (!renderer || width < 4 || height < 4) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const pw = Math.max(4, Math.floor(width * dpr));
        const ph = Math.max(4, Math.floor(height * dpr));

        if (this.curW !== width || this.curH !== height || this.curDpr !== dpr) {
            renderer.setPixelRatio(dpr);
            renderer.setSize(width, height, false);
            this.curW = width;
            this.curH = height;
            this.curDpr = dpr;
        }

        if (renderer.toneMappingExposure !== toneMappingExposure) {
            renderer.toneMappingExposure = toneMappingExposure;
        }

        if (targetCanvas.width !== pw || targetCanvas.height !== ph) {
            targetCanvas.width = pw;
            targetCanvas.height = ph;
        }

        renderer.clear();
        renderer.render(scene, camera);

        const ctx2d = targetCanvas.getContext('2d');
        if (ctx2d) {
            ctx2d.clearRect(0, 0, pw, ph);
            ctx2d.drawImage(renderer.domElement, 0, 0, pw, ph);
        }
    }
}

export const SharedPreviewRenderer = new SharedPreviewRendererImpl();
