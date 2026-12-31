import React, { useEffect, useState } from 'react';
import { ActiveNpcDialogue } from '../../../../types/NpcTypes';
import { NpcSystem } from '../../../../systems/NpcSystem';

/**
 * Interactive NPC Cutscene Dialogue Modal.
 * Zero 60Hz re-renders — only mounts when the player talks to an NPC.
 */
const NpcDialogueModal: React.FC = React.memo(() => {
    const [dialogue, setDialogue] = useState<ActiveNpcDialogue | null>(null);

    useEffect(() => {
        return NpcSystem.subscribeDialogue(setDialogue);
    }, []);

    useEffect(() => {
        if (!dialogue) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                NpcSystem.closeDialogue();
            } else if (e.key >= '1' && e.key <= '9') {
                const idx = parseInt(e.key, 10) - 1;
                if (idx >= 0 && idx < dialogue.choices.length) {
                    NpcSystem.selectDialogueChoice(dialogue.choices[idx].id);
                }
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [dialogue]);

    if (!dialogue) return null;

    return (
        <div
            className="fixed inset-0 z-[260] flex items-end justify-center pb-8 md:pb-12 px-4 pointer-events-auto bg-black/55"
            onClick={(e) => e.stopPropagation()}
        >
            <div className="w-full max-w-2xl bg-zinc-950/95 border-2 border-zinc-700 shadow-2xl overflow-hidden">
                {/* Speaker Header */}
                <div className="flex items-center justify-between px-5 py-3 bg-zinc-900 border-b border-zinc-800">
                    <div className="flex items-center gap-3">
                        <span className="w-2.5 h-2.5 rounded-full bg-purple-400" />
                        <h3 className="font-mono font-black uppercase tracking-widest text-sm md:text-base text-white">
                            {dialogue.name}
                        </h3>
                    </div>
                    <button
                        onClick={() => NpcSystem.closeDialogue()}
                        className="text-xs font-mono uppercase tracking-widest text-zinc-400 hover:text-white px-2 py-1 border border-zinc-700 hover:border-zinc-500 cursor-pointer"
                    >
                        [ESC]
                    </button>
                </div>

                {/* Spoken Dialogue */}
                <div className="px-6 py-5 border-b border-zinc-800/80">
                    <p className="text-zinc-100 text-sm md:text-base leading-relaxed font-sans">
                        “{dialogue.text}”
                    </p>
                </div>

                {/* Dialogue Choices */}
                <div className="p-4 flex flex-col gap-2 bg-black/40">
                    {dialogue.choices.map((c, idx) => {
                        const colorCls =
                            c.highlight === 'purple'
                                ? 'border-purple-500/60 text-purple-200 hover:bg-purple-950/60 hover:border-purple-400'
                                : c.highlight === 'gold'
                                    ? 'border-yellow-500/60 text-yellow-200 hover:bg-yellow-950/50 hover:border-yellow-400'
                                    : 'border-zinc-700/80 text-zinc-200 hover:bg-zinc-800/80 hover:border-zinc-500';

                        return (
                            <button
                                key={c.id}
                                onClick={() => NpcSystem.selectDialogueChoice(c.id)}
                                className={`w-full text-left px-4 py-2.5 border font-mono text-xs md:text-sm transition-colors flex items-center gap-3 cursor-pointer ${colorCls}`}
                            >
                                <span className="text-[11px] opacity-60 font-bold">[{idx + 1}]</span>
                                <span className="flex-1">{c.label}</span>
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
    );
});

export default NpcDialogueModal;
