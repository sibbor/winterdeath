import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { SharedPreviewRenderer } from '../../../utils/ui/SharedPreviewRenderer';
import { EnemyType } from '../../../entities/enemies/EnemyTypes';
import { ZOMBIE_TYPES, BOSSES } from '../../../content/constants';
import { ZombieModels } from '../../../utils/assets/models/ZombieModels';
import { ZombieRenderer } from '../../../core/renderers/ZombieRenderer';
import { BossModels } from '../../../utils/assets/models/BossModels';

interface EnemyPreviewProps {
    enemyType?: EnemyType;
    bossId?: number;
    isLocked?: boolean;
    accentColor?: string;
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

function buildEnemyPreviewModel(enemyType?: EnemyType, bossId?: number, isLocked?: boolean): THREE.Object3D {
    if (bossId !== undefined && BOSSES[bossId]) {
        const data = BOSSES[bossId];
        const boss = BossModels.createBoss('BossPreview', data);
        boss.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
                obj.visible = true;
                if (isLocked) {
                    (obj as THREE.Mesh).material = SILHOUETTE_MAT;
                }
            }
        });
        return boss;
    }

    const type = enemyType ?? EnemyType.WALKER;
    const data = ZOMBIE_TYPES[type] || ZOMBIE_TYPES[EnemyType.WALKER]!;
    const group = new THREE.Group();
    const styleId = type === EnemyType.RUNNER ? 1 : (type === EnemyType.TANK ? 2 : (type === EnemyType.BLOATER ? 3 : 0));
    const geo = ZombieModels.getGeometry(type, 'male').clone();

    if (isLocked) {
        const mesh = new THREE.Mesh(geo, SILHOUETTE_MAT);
        group.add(mesh);
    } else {
        const animAttr = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
        const extraAttr = new THREE.InstancedBufferAttribute(new Float32Array(4), 4);
        geo.setAttribute('aAnimParams', animAttr);
        geo.setAttribute('aAnimExtra', extraAttr);

        const texPreset = type === EnemyType.BLOATER ? 3 : 0;
        const mat = ZombieRenderer.createZombieMaterial(styleId, texPreset);
        const inst = new THREE.InstancedMesh(geo, mat, 1);
        inst.setMatrixAt(0, new THREE.Matrix4());
        inst.instanceMatrix.needsUpdate = true;
        inst.frustumCulled = false;
        group.add(inst);
    }

    const scale = data.scale || 1.0;
    const widthScale = data.widthScale || 1.0;
    group.scale.set(widthScale * scale, scale, widthScale * scale);
    return group;
}

const EnemyPreview: React.FC<EnemyPreviewProps> = React.memo(({ enemyType, bossId, isLocked = false, accentColor }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [isVisible, setIsVisible] = useState(false);
    const [size, setSize] = useState({ width: 0, height: 0 });
    const hoveredRef = useRef(false);
    const renderOnceRef = useRef<(() => void) | null>(null);
    const startLoopRef = useRef<(() => void) | null>(null);

    const orbitRef = useRef({
        dragging: false,
        lastX: 0,
        lastY: 0,
        yaw: 0.48,
        pitch: 0.22,
        zoom: 1.0
    });

    useEffect(() => {
        if (!containerRef.current) return;
        const obs = new IntersectionObserver(
            ([entry]) => setIsVisible(entry.isIntersecting),
            { threshold: 0.08 }
        );
        obs.observe(containerRef.current);
        return () => obs.disconnect();
    }, []);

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
        const camera = new THREE.PerspectiveCamera(40, size.width / size.height, 0.1, 200);

        const hemi = new THREE.HemisphereLight(0xd0e2ff, 0x2c2420, isLocked ? 0.35 : 1.15);
        scene.add(hemi);
        const key = new THREE.DirectionalLight(0xfff0dd, isLocked ? 0.5 : 1.8);
        key.position.set(10, 16, 12);
        scene.add(key);
        const rimColor = accentColor ? new THREE.Color(accentColor) : new THREE.Color(0xef4444);
        const rim = new THREE.DirectionalLight(rimColor, isLocked ? 0.9 : 1.0);
        rim.position.set(-10, 8, -10);
        scene.add(rim);

        const root = new THREE.Group();
        const model = buildEnemyPreviewModel(enemyType, bossId, isLocked);

        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const center = box.getCenter(new THREE.Vector3());
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        const radius = Math.max(0.8, sphere.radius);

        model.position.sub(center);
        root.add(model);
        scene.add(root);

        const baseDist = (radius / Math.sin(THREE.MathUtils.degToRad(camera.fov * 0.5))) * 1.14;

        let rafId = 0;
        let lastTs = performance.now();

        const renderFrame = () => {
            const orb = orbitRef.current;
            const dist = baseDist * orb.zoom;
            const cosP = Math.cos(orb.pitch);
            camera.position.set(
                Math.sin(orb.yaw) * cosP * dist,
                Math.sin(orb.pitch) * dist,
                Math.cos(orb.yaw) * cosP * dist
            );
            camera.lookAt(0, 0, 0);
            SharedPreviewRenderer.renderToCanvas(scene, camera, targetCanvas, size.width, size.height, 1.28);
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
            if (!orb.dragging) orb.yaw += dt * 0.42;
            renderFrame();
        };

        const startLoop = () => {
            if (!rafId) {
                lastTs = performance.now();
                rafId = requestAnimationFrame(animate);
            }
        };

        renderOnceRef.current = renderFrame;
        startLoopRef.current = startLoop;
        renderFrame();

        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            renderOnceRef.current = null;
            startLoopRef.current = null;
            root.traverse(disposeNode);
            scene.clear();
        };
    }, [isVisible, size.width, size.height, enemyType, bossId, isLocked, accentColor]);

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
        orbitRef.current.pitch = THREE.MathUtils.clamp(orbitRef.current.pitch + dy * 0.008, -0.3, 1.15);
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
        orbitRef.current.zoom = THREE.MathUtils.clamp(next, 0.55, 1.7);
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

export default EnemyPreview;
