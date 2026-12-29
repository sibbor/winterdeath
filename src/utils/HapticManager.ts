/**
 * HapticManager — thin wrapper around navigator.vibrate().
 * Silently no-ops on desktop or when the Vibration API is unavailable.
 */

let _lastVibrateTime = 0;

const canVibrate = (): boolean =>
    typeof navigator !== 'undefined' && 'vibrate' in navigator && typeof navigator.vibrate === 'function';

const doVibrate = (pattern: number | number[], minIntervalMs: number = 0) => {
    if (!canVibrate()) return;
    if (minIntervalMs > 0) {
        const now = performance.now();
        if (now - _lastVibrateTime < minIntervalMs) return;
        _lastVibrateTime = now;
    }
    try {
        navigator.vibrate(pattern);
    } catch {
        // Silently fail if blocked by browser policy
    }
};

export const haptic = {
    /** Short crisp pulse — fired on gunshots (debounced so rapid-fire SMG never cancels itself on Pixel linear actuators). */
    gunshot(): void {
        doVibrate(25, 45);
    },

    /** Light hum pulse — fired periodically during continuous weapons (Flamethrower / Arc-Cannon). */
    continuous(): void {
        doVibrate(18, 95);
    },

    /** Two-stage pulse — mag out then mag in feel. */
    reload(): void {
        doVibrate([50, 30, 80]);
    },

    /** Brief tap — weapon swap. */
    weaponSwap(): void {
        doVibrate(20);
    },

    /** Heavy rumble — grenade, boss, misc explosion. */
    explosion(): void {
        doVibrate([80, 40, 120]);
    },

    /** Heavy rumble — grenade, boss, misc explosion. */
    explosionWater(): void {
        doVibrate([20, 45, 30]);
    },

    /** Generic impact pulse with variable intensity (0.0 - 1.0). */
    impact(intensity: number): void {
        const duration = Math.floor(30 + intensity * 40);
        doVibrate(duration);
    }
};

if (typeof window !== 'undefined') {
    (window as any).haptic = haptic;
}
