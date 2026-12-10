import { useState } from 'react';
import { Check, FileWarning, ShieldAlert } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { LANDING_DEMO_PROJECT } from '../../lib/landingDemoData.ts';
import { computeLiveReadiness } from '../../lib/readiness.ts';

type PreviewView = 'workspace' | 'requirements' | 'ambiguity';

export function HeroProductPreview() {
  const [view, setView] = useState<PreviewView>('workspace');
  const [selectedAxis, setSelectedAxis] = useState(3); // Timeline Pressure default
  const shouldReduceMotion = useReducedMotion();

  const { brief } = LANDING_DEMO_PROJECT;
  const readiness = computeLiveReadiness(brief);
  const dims = brief.riskRadar;

  // Miniature SVG 6-axis radar geometry
  const size = 164;
  const cx = size / 2;
  const cy = size / 2;
  const maxR = 54;
  const getPt = (idx: number, score: number) => {
    const a = (Math.PI * 2 * idx) / dims.length - Math.PI / 2;
    const r = (Math.max(0, Math.min(100, score)) / 100) * maxR;
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
  };
  const polyPoints = dims
    .map((d, i) => {
      const pt = getPt(i, d.score);
      return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    })
    .join(' ');

  const activeAxis = dims[selectedAxis] ?? dims[0];

  return (
    <motion.div
      initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay: 0.14, ease: [0.16, 1, 0.3, 1] }}
      className="surface-tactile relative overflow-hidden rounded-2xl border border-white/[0.09] bg-[#101217]"
    >
      {/* Top Window Chrome */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-[#0C0E13] px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="hidden items-center gap-1.5 sm:flex" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/10" />
          </div>
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className="truncate font-medium text-[#F4F1EA]">
              {brief.projectTitle}
            </span>
            <span className="hidden text-[#5E6573] sm:inline" aria-hidden="true">
              ·
            </span>
            <span className="hidden font-mono text-[11px] text-[#D6B87C] sm:inline whitespace-nowrap">
              Interactive Demonstration
            </span>
          </div>
        </div>

        <div className="surface-well flex items-center gap-1 rounded-lg p-0.5">
          {(
            [
              { id: 'workspace', label: 'Workspace' },
              { id: 'requirements', label: 'Requirements' },
              { id: 'ambiguity', label: 'Ambiguity' },
            ] as { id: PreviewView; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setView(tab.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                view === tab.id
                  ? 'bg-[#1D212A] text-[#F4F1EA] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                  : 'text-[#8C93A0] hover:text-[#E5E0D5]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Preview Body */}
      <div className="p-4 sm:p-6">
        <AnimatePresence mode="wait">
          {view === 'workspace' && (
            <motion.div
              key="workspace"
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="grid grid-cols-1 gap-4 lg:grid-cols-12"
            >
              {/* Left: Readiness + Counts */}
              <div className="space-y-4 lg:col-span-7">
                <div className="rounded-xl border border-white/[0.06] bg-[#14171D] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] font-medium text-[#8C93A0]">
                        Project Readiness Index
                      </p>
                      <div className="mt-1 flex items-baseline gap-2.5">
                        <span className="font-mono text-3xl font-semibold tabular-nums text-[#D6B87C]">
                          {readiness.adjustedScore}
                        </span>
                        <span className="text-xs text-[#8C93A0]">
                          / 100 · {readiness.verdict}
                        </span>
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px] tabular-nums text-[#9BA1AC]">
                      <div>{brief.confirmedRequirements.length} Confirmed</div>
                      <div className="text-[#E0A96D]">
                        {brief.ambiguousRequirements.length} Ambiguous ·{' '}
                        {brief.missingRequirements.length} Missing
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[
                      { label: 'Clarity', value: readiness.breakdown.clarity },
                      { label: 'Completeness', value: readiness.breakdown.completeness },
                      { label: 'Feasibility', value: readiness.breakdown.feasibility },
                      { label: 'Alignment', value: readiness.breakdown.alignment },
                    ].map((m) => (
                      <div key={m.label}>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#8C93A0]">{m.label}</span>
                          <span className="font-mono tabular-nums text-[#E5E0D5]">
                            {m.value}
                          </span>
                        </div>
                        <div className="surface-well mt-1 h-1.5 w-full overflow-hidden rounded-full">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#B8985B] to-[#E3C88E]"
                            style={{ width: `${m.value}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Highlighted Evidence Preview */}
                <div className="rounded-xl border border-white/[0.06] bg-[#14171D] p-4">
                  <div className="flex items-center justify-between text-[11px] text-[#8C93A0]">
                    <span className="font-medium text-[#E5E0D5]">
                      Extracted Specification Snapshot
                    </span>
                    <span>Verified in source email</span>
                  </div>
                  <div className="mt-3 space-y-2.5">
                    <div className="flex items-start gap-2.5 rounded-lg border border-white/[0.05] bg-[#0E1015] p-2.5">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F4F1EA]">
                          {brief.confirmedRequirements[0].title}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] italic text-[#8C93A0]">
                          &ldquo;{brief.confirmedRequirements[0].evidenceQuote}&rdquo;
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5 rounded-lg border border-white/[0.05] bg-[#0E1015] p-2.5">
                      <FileWarning className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D6B87C]" />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F4F1EA]">
                          {brief.ambiguousRequirements[0].title}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-[#9BA1AC]">
                          Suggested SLA: {brief.ambiguousRequirements[0].suggestedInterpretation}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right: Miniature Scope Risk Radar + Drivers */}
              <div className="flex flex-col justify-between rounded-xl border border-white/[0.06] bg-[#14171D] p-4 lg:col-span-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-[#F4F1EA]">
                      Scope Risk Radar
                    </p>
                    <p className="text-[11px] text-[#8C93A0]">
                      Click node to inspect axis
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-[#E07A5F]">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    {activeAxis.score}/100
                  </span>
                </div>

                <div className="my-2 flex items-center justify-center">
                  <svg
                    viewBox={`0 0 ${size} ${size}`}
                    className="h-40 w-40 overflow-visible"
                    role="img"
                    aria-label="Demonstration Scope Risk Radar"
                  >
                    {[33, 66, 100].map((ring) => (
                      <polygon
                        key={ring}
                        points={dims
                          .map((_, i) => {
                            const pt = getPt(i, ring);
                            return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                          })
                          .join(' ')}
                        fill="none"
                        stroke="rgba(255,255,255,0.08)"
                        strokeWidth="1"
                      />
                    ))}
                    {dims.map((_, i) => {
                      const edge = getPt(i, 100);
                      return (
                        <line
                          key={i}
                          x1={cx}
                          y1={cy}
                          x2={edge.x}
                          y2={edge.y}
                          stroke="rgba(255,255,255,0.06)"
                          strokeWidth="1"
                        />
                      );
                    })}
                    <polygon
                      points={polyPoints}
                      fill="rgba(214, 184, 124, 0.16)"
                      stroke="#D6B87C"
                      strokeWidth="1.75"
                    />
                    {dims.map((dim, i) => {
                      const pt = getPt(i, dim.score);
                      const isActive = i === selectedAxis;
                      return (
                        <circle
                          key={dim.axis}
                          cx={pt.x}
                          cy={pt.y}
                          r={isActive ? 4.8 : 3.4}
                          fill={
                            isActive
                              ? '#F4F1EA'
                              : dim.score >= 75
                                ? '#E07A5F'
                                : '#D6B87C'
                          }
                          className="cursor-pointer transition-all"
                          onClick={() => setSelectedAxis(i)}
                        />
                      );
                    })}
                  </svg>
                </div>

                <div className="border-t border-white/[0.06] pt-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#F4F1EA]">
                      {activeAxis.axis}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#D6B87C]">
                      {activeAxis.score}/100
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#9BA1AC]">
                    {activeAxis.summary}
                  </p>
                </div>
              </div>
            </motion.div>
          )}

          {view === 'requirements' && (
            <motion.div
              key="requirements"
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="grid grid-cols-1 gap-3 md:grid-cols-2"
            >
              {brief.confirmedRequirements.map((req) => (
                <div
                  key={req.id}
                  className="rounded-xl border border-white/[0.06] bg-[#14171D] p-3.5"
                >
                  <div className="flex items-center justify-between text-[11px] text-[#8C93A0]">
                    <span>
                      {req.priority} · {req.category}
                    </span>
                    <span
                      className={
                        req.status === 'approved'
                          ? 'text-emerald-400'
                          : 'text-[#D6B87C]'
                      }
                    >
                      {req.status === 'approved' ? 'Approved' : 'Pending Review'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs font-semibold text-[#F4F1EA]">
                    {req.title}
                  </p>
                  <p className="mt-1 text-[11px] italic text-[#9BA1AC]">
                    Evidence: &ldquo;{req.evidenceQuote}&rdquo;
                  </p>
                </div>
              ))}
            </motion.div>
          )}

          {view === 'ambiguity' && (
            <motion.div
              key="ambiguity"
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="grid grid-cols-1 gap-3 md:grid-cols-2"
            >
              {brief.ambiguousRequirements.map((amb) => (
                <div
                  key={amb.id}
                  className="rounded-xl border border-white/[0.06] bg-[#14171D] p-4"
                >
                  <p className="text-[11px] font-medium text-[#E0A96D]">
                    Ambiguity Flagged
                  </p>
                  <p className="mt-1 text-xs font-semibold text-[#F4F1EA]">
                    {amb.title}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#9BA1AC]">
                    {amb.ambiguityReason}
                  </p>
                  <p className="mt-2 text-[11px] text-[#D6B87C]">
                    Baseline: {amb.suggestedInterpretation}
                  </p>
                </div>
              ))}
              {brief.missingRequirements.slice(0, 2).map((miss) => (
                <div
                  key={miss.id}
                  className="rounded-xl border border-white/[0.06] bg-[#14171D] p-4"
                >
                  <p className="text-[11px] font-medium text-[#E07A5F]">
                    Missing Specification · {miss.impact} Impact
                  </p>
                  <p className="mt-1 text-xs font-semibold text-[#F4F1EA]">
                    {miss.title}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#9BA1AC]">
                    {miss.description}
                  </p>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
