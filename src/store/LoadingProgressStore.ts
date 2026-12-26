// Lightweight Zero-GC loading progress pub-sub store (0..100%)
// Decouples engine/preloader/sector-builder progress from React root re-renders.

type ProgressListener = (progress: number) => void;

let _progress = 0;
const _listeners = new Set<ProgressListener>();

export const LoadingProgressStore = {
    get(): number {
        return _progress;
    },

    reset(): void {
        _progress = 0;
        _listeners.forEach((fn) => fn(0));
    },

    /**
     * Monotonically advances loading progress (clamped 0..100).
     * Never jumps backwards during a single loading transition.
     */
    set(percent: number): void {
        const clamped = Math.max(0, Math.min(100, Math.round(percent)));
        if (clamped <= _progress && clamped < 100) return;
        if (clamped === _progress) return;
        _progress = clamped;
        _listeners.forEach((fn) => fn(_progress));
    },

    subscribe(fn: ProgressListener): () => void {
        _listeners.add(fn);
        fn(_progress);
        return () => {
            _listeners.delete(fn);
        };
    }
};
