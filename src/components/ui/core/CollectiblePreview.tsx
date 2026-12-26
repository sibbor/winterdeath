import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ModelFactory } from '../../../utils/assets';
import { t } from '../../../utils/i18n';

interface CollectiblePreviewProps {
    type: string;
    isLocked?: boolean;
    autoReady?: boolean;
}

/**
 * Optimization: Static disposal function to avoid 
 * allocation of anonymous functions during cleanup.
 */
const disposeNode = (node: THREE.Object3D) => {
    if (!(node instanceof THREE.Mesh)) return;

    if (node.geometry && !node.geometry.userData?.isSharedAsset) {
        node.geometry.dispose();
    }

    if (node.material) {
        if (Array.isArray(node.material)) {
            for (let i = 0; i < node.material.length; i++) {
                const mat = node.material[i];
                if (!mat.userData?.isSharedAsset) {
                    disposeMaterialTextures(mat);
                    mat.dispose();
                }
            }
        } else if (!node.material.userData?.isSharedAsset) {
            disposeMaterialTextures(node.material);
            node.material.dispose();
        }
    }
};

/**
 * Helper to ensure non-shared GPU textures are freed without disposing global shared textures.
 */
const disposeMaterialTextures = (material: THREE.Material) => {
    const m = material as any;
    if (m.map && !m.map.userData?.isSharedAsset) m.map.dispose();
    if (m.lightMap && !m.lightMap.userData?.isSharedAsset) m.lightMap.dispose();
    if (m.bumpMap && !m.bumpMap.userData?.isSharedAsset) m.bumpMap.dispose();
    if (m.normalMap && !m.normalMap.userData?.isSharedAsset) m.normalMap.dispose();
    if (m.specularMap && !m.specularMap.userData?.isSharedAsset) m.specularMap.dispose();
    if (m.envMap && !m.envMap.userData?.isSharedAsset) m.envMap.dispose();
};

/**
 * Build a PMREM-prefiltered environment cube map from a simple gradient.
 * Must be called AFTER a WebGLRenderer exists so PMREMGenerator can
 * compile its internal shaders on that context.
 * The raw equirectangular texture is disposed immediately after processing
 * to free GPU memory — only the filtered cube is kept.
 */
const buildPmremEnvMap = (renderer: THREE.WebGLRenderer): THREE.Texture => {
    const canvas = document.createElement('canvas');
    // 256×128 is sufficient for a simple gradient env map and keeps GPU cost low.
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
        const gradient = ctx.createLinearGradient(0, 0, 0, 128);
        gradient.addColorStop(0,   '#555566'); // Sky
        gradient.addColorStop(0.5, '#ffffff'); // Horizon (bright reflection)
        gradient.addColorStop(1,   '#222222'); // Ground
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, 256, 128);
    }
    const equirect = new THREE.CanvasTexture(canvas);
    equirect.mapping = THREE.EquirectangularReflectionMapping;

    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envMap = pmrem.fromEquirectangular(equirect).texture;

    // Release the PMREM generator and the temporary equirectangular texture.
    pmrem.dispose();
    equirect.dispose();

    return envMap;
};

const CollectiblePreview: React.FC<CollectiblePreviewProps> = ({ type, isLocked, autoReady }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [isVisible, setIsVisible] = useState(autoReady || false);
    const [isReady, setIsReady] = useState(autoReady || false);

    // Optimization: Use refs for THREE objects to ensure they are 
    // preserved during visibility changes but disposed of correctly on unmount.
    const [size, setSize] = useState({ width: 0, height: 0 });
    const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
    const sceneRef = useRef<THREE.Scene | null>(null);
    const meshRef = useRef<THREE.Object3D | null>(null);
    const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
    const groupRef = useRef<THREE.Group | null>(null);

    useEffect(() => {
        if (!containerRef.current || autoReady) return;
        const observer = new IntersectionObserver(
            ([entry]) => setIsVisible(entry.isIntersecting),
            { threshold: 0.1 }
        );
        observer.observe(containerRef.current);
        return () => observer.disconnect();
    }, [autoReady]);

    useEffect(() => {
        if (!containerRef.current) return;

        const container = containerRef.current;
        const observer = new ResizeObserver((entries) => {
            if (!entries.length) return;
            const { width, height } = entries[0].contentRect;
            // Only update if size is valid to avoid redundant renders of 0x0
            if (width > 0 && height > 0) {
                setSize({ width, height });
            }
        });

        observer.observe(container);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        if (autoReady || !isVisible || isLocked) return;
        const timer = setTimeout(() => setIsReady(true), 150);
        return () => clearTimeout(timer);
    }, [isVisible, isLocked, autoReady]);

    // --- THREE.js INITIALIZATION ---
    useEffect(() => {
        if (!isReady || isLocked || !containerRef.current) return;

        const container = containerRef.current;
        const width = size.width > 0 ? size.width : container.clientWidth || 256;
        const height = size.height > 0 ? size.height : container.clientHeight || 256;

        const scene = new THREE.Scene();

        const aspect = width / Math.max(0.1, height);
        const camera = new THREE.PerspectiveCamera(45, aspect, 0.01, 100);

        // --- Camera placement ---
        camera.position.set(0, 0.1, 1.4);
        camera.lookAt(0, 0, 0);

        const renderer = new THREE.WebGLRenderer({
            antialias: true,
            alpha: true,
            powerPreference: 'high-performance',
            precision: 'mediump'
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setSize(width, height);
        container.appendChild(renderer.domElement);

        // Build the PMREM-filtered env map now that we have a live renderer.
        // Assigning this (not a raw equirectangular texture) to scene.environment
        // is what Three.js MeshStandardMaterial physically expects — skipping
        // PMREM causes the HLSL/GLSL polar-face divide-by-zero warnings.
        const pmremEnvMap = buildPmremEnvMap(renderer);
        scene.environment = pmremEnvMap;

        // --- Lighting ---
        const ambientLight = new THREE.AmbientLight(0xffffff, 0.4);
        scene.add(ambientLight);

        // Main light, top front
        const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
        dirLight.position.set(2, 2, 2);
        scene.add(dirLight);

        // Rim light, top back
        const backLight = new THREE.DirectionalLight(0xaaccff, 0.8);
        backLight.position.set(-2, 1, -2);
        scene.add(backLight);

        const group = new THREE.Group();
        const originalMesh = ModelFactory.createCollectible(type);
        const mesh = originalMesh.clone();

        mesh.traverse((child: any) => {
            if (child.isMesh && child.material) {
                if (Array.isArray(child.material)) {
                    const mats = child.material;
                    const newMats = new Array(mats.length);
                    for (let i = 0; i < mats.length; i++) {
                        newMats[i] = mats[i].clone();
                        newMats[i].needsUpdate = true;
                    }
                    child.material = newMats;
                } else {
                    child.material = child.material.clone();
                    child.material.needsUpdate = true;
                }
            }
        });

        const worldLight = mesh.getObjectByName('collectibleGlow');
        if (worldLight) mesh.remove(worldLight);

        // --- Auto-Scale & Auto-Center ---
        // Calculate how large the model is
        const box = new THREE.Box3().setFromObject(mesh);
        const sizeObj = box.getSize(new THREE.Vector3());

        // Find the largest dimension (X, Y, or Z) and scale up/down to exactly 0.9 units
        // (Reduced from 1.2 to 0.9 so the object "rests" a bit better in the box)
        const maxDim = Math.max(sizeObj.x, sizeObj.y, sizeObj.z);
        if (maxDim > 0.0001) {
            const scaleFactor = 0.9 / maxDim;
            mesh.scale.setScalar(scaleFactor);
        }

        // After scaling: Find the new center and move the mesh so its center is exactly at the origin (0,0,0)
        const scaledBox = new THREE.Box3().setFromObject(mesh);
        const center = scaledBox.getCenter(new THREE.Vector3());
        mesh.position.sub(center);

        // A "Cheat shadow" under the object to ground it.
        const shadowGeo = new THREE.PlaneGeometry(1, 1);
        const shadowMat = new THREE.MeshBasicMaterial({
            color: 0x000000,
            transparent: true,
            opacity: 0.4,
            depthWrite: false
        });

        // Create a simple radial gradient for the shadow
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 128;
        const ctx = canvas.getContext('2d');
        if (ctx) {
            const grd = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
            grd.addColorStop(0, 'rgba(0,0,0,1)');
            grd.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grd;
            ctx.fillRect(0, 0, 128, 128);
            const texture = new THREE.CanvasTexture(canvas);
            texture.minFilter = THREE.LinearFilter;
            shadowMat.map = texture;
        }

        const dropShadow = new THREE.Mesh(shadowGeo, shadowMat);
        dropShadow.rotation.x = -Math.PI / 2;
        // Place the shadow just below the object's bounding box bottom
        dropShadow.position.y = -0.5;
        scene.add(dropShadow);
        // -----------------------------------------------

        group.add(mesh);
        scene.add(group);

        rendererRef.current = renderer;
        sceneRef.current = scene;
        meshRef.current = mesh;
        cameraRef.current = camera;
        groupRef.current = group;

        return () => {
            mesh.traverse(disposeNode);
            dropShadow.geometry.dispose();
            disposeMaterialTextures(dropShadow.material);
            (dropShadow.material as THREE.Material).dispose();
            pmremEnvMap.dispose();
            scene.clear();
            renderer.dispose();
            renderer.forceContextLoss();
            if (container.contains(renderer.domElement)) {
                container.removeChild(renderer.domElement);
            }
            rendererRef.current = null;
            sceneRef.current = null;
            meshRef.current = null;
            cameraRef.current = null;
            groupRef.current = null;
        };
    }, [type, isLocked, isReady]);

    // --- ZERO-GC RESIZE HANDLER ---
    useEffect(() => {
        if (rendererRef.current && cameraRef.current && size.width > 0 && size.height > 0) {
            rendererRef.current.setSize(size.width, size.height);
            cameraRef.current.aspect = size.width / size.height;
            cameraRef.current.updateProjectionMatrix();
        }
    }, [size]);

    // --- ANIMATION LOOP ---
    useEffect(() => {
        const renderer = rendererRef.current;
        const scene = sceneRef.current;
        const group = groupRef.current;
        const camera = cameraRef.current;

        if (!renderer || !scene || !group || !camera || !isVisible) return;

        let animeId: number;
        const animate = () => {
            animeId = requestAnimationFrame(animate);
            group.rotation.y += 0.015;
            renderer.render(scene, camera);
        };

        animate();
        return () => cancelAnimationFrame(animeId);
    }, [isVisible, isReady]);

    return (
        <div ref={containerRef} className="w-full h-full relative flex items-center justify-center overflow-hidden">
            {isLocked ? (
                <div className="flex flex-col items-center justify-center gap-2 opacity-30 select-none">
                    <span className="text-zinc-600 text-6xl font-black">?</span>
                    <span className="text-[10px] font-mono text-zinc-500 uppercase tracking-widest">{type}</span>
                </div>
            ) : !isReady ? (
                <div className="text-[10px] font-mono text-zinc-700 uppercase animate-pulse">
                    {t('ui.scanning')}
                </div>
            ) : null}
        </div>
    );
};

export default CollectiblePreview;
