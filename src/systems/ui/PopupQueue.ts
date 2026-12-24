/**
 * Unified UI Popup Queue (Zero-hitch sequential presentation for Discovery & Challenge banners).
 * Guarantees only one toast/banner is visible at a time with a calm breather gap between items,
 * preventing frantic overlapping popups and synchronous layout reflows.
 */

export type PopupKind = 'discovery' | 'challenge';

export interface DiscoveryQueueItem {
    kind: 'discovery';
    dedupKey: string;
    numericId: number;
    discoveryType: number;
}

export interface ChallengeQueueItem {
    kind: 'challenge';
    dedupKey: string;
    challengeId: number;
    tier: number;
}

export type QueuedPopupItem = DiscoveryQueueItem | ChallengeQueueItem;

type PopupPresenter = (item: QueuedPopupItem) => void;

const BREATHER_MS = 450;
const MAX_QUEUE_SIZE = 16;

class UIPopupQueueController {
    private queue: QueuedPopupItem[] = [];
    private activeKey: string | null = null;
    private isBusy: boolean = false;
    private cooldownTimer: ReturnType<typeof setTimeout> | null = null;
    private presenters: Partial<Record<PopupKind, PopupPresenter>> = {};

    public register(kind: PopupKind, presenter: PopupPresenter) {
        this.presenters[kind] = presenter;
        this.pump();
    }

    public unregister(kind: PopupKind) {
        delete this.presenters[kind];
    }

    public enqueue(item: QueuedPopupItem) {
        // Deduplicate against active banner or pending items
        if (this.activeKey === item.dedupKey) return;
        for (let i = 0; i < this.queue.length; i++) {
            if (this.queue[i].dedupKey === item.dedupKey) return;
        }
        if (this.queue.length >= MAX_QUEUE_SIZE) {
            this.queue.shift();
        }
        this.queue.push(item);
        this.pump();
    }

    public notifyDone(dedupKey?: string) {
        if (dedupKey && this.activeKey && this.activeKey !== dedupKey) return;
        this.activeKey = null;

        if (this.cooldownTimer) {
            clearTimeout(this.cooldownTimer);
            this.cooldownTimer = null;
        }

        // Calm breather gap before showing the next queued popup
        this.cooldownTimer = setTimeout(() => {
            this.cooldownTimer = null;
            this.isBusy = false;
            this.pump();
        }, BREATHER_MS);
    }

    public clear() {
        this.queue.length = 0;
        this.activeKey = null;
        this.isBusy = false;
        if (this.cooldownTimer) {
            clearTimeout(this.cooldownTimer);
            this.cooldownTimer = null;
        }
    }

    private pump() {
        if (this.isBusy || this.queue.length === 0) return;

        const next = this.queue[0];
        const presenter = this.presenters[next.kind];
        if (!presenter) return;

        this.queue.shift();
        this.isBusy = true;
        this.activeKey = next.dedupKey;

        // Schedule DOM presentation on next animation frame to avoid mid-frame layout stalls
        requestAnimationFrame(() => {
            presenter(next);
        });
    }
}

export const PopupQueue = new UIPopupQueueController();
