import { motion, AnimatePresence } from 'motion/react';

interface TransitionOverlayProps {
  isTransitioning: boolean;
  targetViewName?: string;
}

export function TransitionOverlay({ isTransitioning, targetViewName }: TransitionOverlayProps) {
  return (
    <AnimatePresence>
      {isTransitioning && (
        <motion.div
          aria-hidden="true"
          initial={{ clipPath: 'polygon(0% 0%, 0% 0%, 0% 100%, 0% 100%)' }}
          animate={{ clipPath: 'polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%)' }}
          exit={{ clipPath: 'polygon(100% 0%, 100% 0%, 100% 100%, 100% 100%)' }}
          transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-gradient-to-br from-[#070806] via-[#171914] to-[#050605]"
        >
          {/* Animated orange gradient wipe sweep */}
          <motion.div
            initial={{ x: '-100%', opacity: 0.9 }}
            animate={{ x: '100%', opacity: 0.9 }}
            transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
            className="absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-[#F15A24]/40 to-transparent blur-xl"
          />

          <div className="relative z-10 flex flex-col items-center gap-3 text-center px-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -8 }}
              transition={{ duration: 0.35, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
              className="surface-tactile rounded-2xl border border-[#FF7135]/40 bg-[#11130F]/95 px-8 py-6 shadow-2xl"
            >
              <div className="flex items-center justify-center gap-2 mb-2">
                <span className="h-2 w-2 rounded-full bg-[#B9F451] animate-ping" />
                <span className="font-mono text-xs uppercase tracking-widest text-[#FF7135]">
                  CLARIVO // SYSTEM TRANSITION
                </span>
              </div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-[#F4F1E8]">
                {targetViewName ? `Opening ${targetViewName}...` : 'Synthesizing Workspace...'}
              </h2>
              <p className="mt-1 font-mono text-xs text-[#A5A69B]">
                Securing evidence-backed intelligence state.
              </p>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
