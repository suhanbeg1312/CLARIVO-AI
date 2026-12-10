import { lazy, Suspense } from 'react';
import type { LiveReadinessState } from '../lib/readiness.ts';
import { SpatialCard } from './SpatialCard.tsx';

const ReadinessOrb3D = lazy(() =>
  import('./ReadinessOrb3D.tsx').then((m) => ({ default: m.ReadinessOrb3D }))
);

interface ReadinessGaugeProps {
  readiness: LiveReadinessState;
  rationale: string;
}

export function ReadinessGauge({ readiness, rationale }: ReadinessGaugeProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(readiness.adjustedScore)));

  const metrics: { label: string; value: number }[] = [
    { label: 'Clarity', value: readiness.breakdown.clarity },
    { label: 'Completeness', value: readiness.breakdown.completeness },
    { label: 'Feasibility', value: readiness.breakdown.feasibility },
    { label: 'Alignment', value: readiness.breakdown.alignment },
  ];

  return (
    <SpatialCard tiltIntensity="subtle" className="h-full p-6">
      <div className="flex h-full flex-col justify-between gap-6 sm:flex-row sm:items-center">
        <div className="flex flex-col items-center">
          <Suspense
            fallback={
              <div className="surface-well flex h-[184px] w-[184px] items-center justify-center rounded-full">
                <span className="font-mono text-2xl font-semibold tabular-nums text-[#D6B87C]">
                  {clamped}
                </span>
              </div>
            }
          >
            <ReadinessOrb3D score={clamped} delta={readiness.delta} />
          </Suspense>
          <span className="mt-1 text-[11px] text-[#737A87]">
            Drag orb to inspect
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-display text-base font-semibold text-[#F4F1EA]">
              Project Readiness Index
            </h3>
            <span className="text-xs font-medium text-[#D6B87C]">
              {readiness.verdict}
            </span>
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8C93A0]">
            <span className="font-mono tabular-nums">
              AI baseline: {readiness.baseScore}/100
            </span>
            {readiness.delta !== 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-mono tabular-nums ${
                    readiness.delta > 0 ? 'text-emerald-400' : 'text-[#E07A5F]'
                  }`}
                >
                  {readiness.delta > 0 ? `+${readiness.delta}` : readiness.delta} live adjustment
                </span>
              </>
            )}
          </div>

          <p className="mt-2.5 text-sm leading-relaxed text-[#A3A9B5]">{rationale}</p>

          {readiness.reasons.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {readiness.reasons.slice(0, 3).map((reason, idx) => (
                <span
                  key={idx}
                  className="rounded border border-white/[0.08] bg-[#0D1119] px-2 py-0.5 text-[11px] text-[#B6BCC8]"
                >
                  {reason}
                </span>
              ))}
            </div>
          )}

          <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3">
            {metrics.map((m) => (
              <div key={m.label}>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#9BA1AC]">{m.label}</span>
                  <span className="font-mono font-medium tabular-nums text-[#E5E0D5]">
                    {m.value}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#1C2028]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#B8985B] to-[#E3C88E] transition-all duration-500"
                    style={{ width: `${Math.max(0, Math.min(100, m.value))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </SpatialCard>
  );
}
