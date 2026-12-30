import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { HoldableID } from '../../../entities/player/CombatTypes';
import { WeaponModels } from '../../../utils/assets/models/WeaponModels';
import { SharedPreviewRenderer } from '../../../utils/ui/SharedPreviewRenderer';

interface WeaponPreviewProps {
    weaponId: HoldableID;
    accentColor?: string;
}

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

const WeaponPreview: React.FC<WeaponPreviewProps> = React.memo(({ weaponId, accentColor }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [isVisible, setIsVisible] = useState(false);
    const [size, setSize] = useState({ width: 0, height: 0 });
    const hoveredRef = useRef(false);
    const renderOnceRef = useRef<(() => void) | null>(null);
    const startLoopRef = useRef<(() => void) | null>(null);

    const orbitRef = useRef({
        dragging: false,
        didDrag: false,
        startX: 0,
        startY: 0,
        lastX: 0,
        lastY: 0,
        yaw: 0.72,
        pitch: 0.24,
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
        const camera = new THREE.PerspectiveCamera(36, size.width / size.height, 0.05, 50);

        const hemi = new THREE.HemisphereLight(0xdceaff, 0x2a2622, 1.25);
        scene.add(hemi);
        const key = new THREE.DirectionalLight(0xfff5e4, 2.0);
        key.position.set(4, 6, 5);
        scene.add(key);
        const rimColor = accentColor ? new THREE.Color(accentColor) : new THREE.Color(0x66aaff);
        const rim = new THREE.DirectionalLight(rimColor, 1.15);
        rim.position.set(-4, 2, -4);
        scene.add(rim);

        const root = new THREE.Group();
        const built = WeaponModels.createWeapon(weaponId);
        const model = built.mesh;

        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const center = box.getCenter(new THREE.Vector3());
        const sphere = box.getBoundingSphere(new THREE.Sphere());
        const radius = Math.max(0.22, sphere.radius);

        model.position.sub(center);
        root.add(model);
        scene.add(root);

        const baseDist = (radius / Math.sin(THREE.MathUtils.degToRad(camera.fov * 0.5))) * 1.12;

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
            SharedPreviewRenderer.renderToCanvas(scene, camera, targetCanvas, size.width, size.height, 1.3);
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
            if (!orb.dragging) orb.yaw += dt * 0.55;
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

        // Render 1 crisp static snapshot immediately (0% idle GPU!)
        renderFrame();

        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            renderOnceRef.current = null;
            startLoopRef.current = null;
            root.traverse(disposeNode);
            scene.clear();
        };
    }, [isVisible, size.width, size.height, weaponId, accentColor]);

    const onPointerDown = (e: React.PointerEvent) => {
        orbitRef.current.dragging = true;
        orbitRef.current.didDrag = false;
        orbitRef.current.startX = e.clientX;
        orbitRef.current.startY = e.clientY;
        orbitRef.current.lastX = e.clientX;
        orbitRef.current.lastY = e.clientY;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        startLoopRef.current?.();
    };

    const onPointerMove = (e: React.PointerEvent) => {
        if (!orbitRef.current.dragging) return;
        const dx = e.clientX - orbitRef.current.lastX;
        const dy = e.clientY - orbitRef.current.lastY;
        const totalDx = e.clientX - orbitRef.current.startX;
        const totalDy = e.clientY - orbitRef.current.startY;
        if (totalDx * totalDx + totalDy * totalDy > 36) {
            orbitRef.current.didDrag = true;
        }
        orbitRef.current.lastX = e.clientX;
        orbitRef.current.lastY = e.clientY;
        orbitRef.current.yaw -= dx * 0.012;
        orbitRef.current.pitch = THREE.MathUtils.clamp(orbitRef.current.pitch + dy * 0.009, -0.8, 1.15);
    };

    const onPointerUp = (e: React.PointerEvent) => {
        orbitRef.current.dragging = false;
        try {
            (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
        } catch { /* ignore */ }
    };

    const onClick = (e: React.MouseEvent) => {
        // Only swallow click if the user actually dragged to orbit the 3D weapon;
        // a normal click bubbles up to select/equip the weapon card!
        if (orbitRef.current.didDrag) {
            e.stopPropagation();
            orbitRef.current.didDrag = false;
        }
    };

    const onWheel = (e: React.WheelEvent) => {
        e.stopPropagation();
        const next = orbitRef.current.zoom + (e.deltaY > 0 ? 0.1 : -0.1);
        orbitRef.current.zoom = THREE.MathUtils.clamp(next, 0.55, 1.75);
        renderOnceRef.current?.();
    };

    const onPointerEnter = () => {
        hoveredRef.current = true;
        startLoopRef.current?.();
    };

    const onPointerLeave = () => {
        hoveredRef.current = false;
    };

    return (
        <div
            ref={containerRef}
            onClick={onClick}
            onPointerEnter={onPointerEnter}
            onPointerLeave={onPointerLeave}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onWheel={onWheel}
            className="w-full h-full relative select-none cursor-pointer active:cursor-grabbing overflow-hidden"
        >
            <canvas ref={canvasRef} className="w-full h-full block pointer-events-none" />
        </div>
    );
});

export default WeaponPreview;
