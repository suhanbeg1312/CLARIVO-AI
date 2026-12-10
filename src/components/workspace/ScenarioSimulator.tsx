import { useMemo, useState } from 'react';
import { RotateCcw, SlidersHorizontal } from 'lucide-react';
import { computeLiveReadiness } from '../../lib/readiness.ts';
import type { AnalysisBrief } from '../../types/clarivo.ts';
import { SpatialCard } from '../SpatialCard.tsx';

interface ScenarioSimulatorProps {
  brief: AnalysisBrief;
}

export function ScenarioSimulator({ brief }: ScenarioSimulatorProps) {
  const [answerP0, setAnswerP0] = useState(false);
  const [resolveAmbiguities, setResolveAmbiguities] = useState(false);
  const [closeMissingGaps, setCloseMissingGaps] = useState(false);
  const [mitigateHighRisks, setMitigateHighRisks] = useState(false);
  const [pullDeadlineForward, setPullDeadlineForward] = useState(false);
  const [postponedReqId, setPostponedReqId] = useState('');

  const hasAnyToggle =
    answerP0 ||
    resolveAmbiguities ||
    closeMissingGaps ||
    mitigateHighRisks ||
    pullDeadlineForward ||
    Boolean(postponedReqId);

  const actualReadiness = useMemo(() => computeLiveReadiness(brief), [brief]);
  const actualAvgRisk = useMemo(() => {
    if (brief.riskRadar.length === 0) return 0;
    return Math.round(
      brief.riskRadar.reduce((s, d) => s + d.score, 0) / brief.riskRadar.length
    );
  }, [brief.riskRadar]);
  const actualUnansweredP0 = useMemo(
    () =>
      brief.prioritisedQuestions.filter(
        (q) =>
          q.priority === 'P0' &&
          q.status !== 'rejected' &&
          (!q.answerNotes || q.answerNotes.trim().length === 0)
      ).length,
    [brief.prioritisedQuestions]
  );

  // Pure isolated simulation computation — never writes back to `brief`
  const simulated = useMemo(() => {
    const cloned: AnalysisBrief = {
      ...brief,
      confirmedRequirements: brief.confirmedRequirements.map((r) =>
        postponedReqId && r.id === postponedReqId
          ? { ...r, status: 'rejected' as const }
          : { ...r }
      ),
      ambiguousRequirements: brief.ambiguousRequirements.map((a) =>
        resolveAmbiguities ? { ...a, status: 'approved' as const } : { ...a }
      ),
      missingRequirements: brief.missingRequirements.map((m) =>
        closeMissingGaps ? { ...m, status: 'approved' as const } : { ...m }
      ),
      prioritisedQuestions: brief.prioritisedQuestions.map((q) =>
        answerP0 && q.priority === 'P0' && q.status !== 'rejected'
          ? {
              ...q,
              status: 'approved' as const,
              answerNotes: q.answerNotes || 'Simulated P0 clarification resolved',
            }
          : { ...q }
      ),
      scopeRisks: brief.scopeRisks.map((r) =>
        mitigateHighRisks && r.severity === 'High'
          ? { ...r, status: 'approved' as const }
          : { ...r }
      ),
      readinessBreakdown: { ...brief.readinessBreakdown },
    };

    if (pullDeadlineForward) {
      cloned.readinessIndex = Math.max(15, cloned.readinessIndex - 10);
      cloned.readinessBreakdown.feasibility = Math.max(
        10,
        cloned.readinessBreakdown.feasibility - 18
      );
    }

    const readiness = computeLiveReadiness(cloned);

    let simulatedAvgRisk = actualAvgRisk;
    if (mitigateHighRisks) simulatedAvgRisk = Math.max(10, simulatedAvgRisk - 14);
    if (pullDeadlineForward) simulatedAvgRisk = Math.min(98, simulatedAvgRisk + 16);
    if (postponedReqId) simulatedAvgRisk = Math.max(10, simulatedAvgRisk - 5);

    const simulatedP0Open = answerP0 ? 0 : actualUnansweredP0;
    const affectedDependencies = postponedReqId
      ? (brief.dependencies || []).filter(
          (d) => d.sourceId === postponedReqId || d.targetId === postponedReqId
        ).length
      : 0;

    return {
      readiness,
      simulatedAvgRisk,
      simulatedP0Open,
      affectedDependencies,
    };
  }, [
    brief,
    answerP0,
    resolveAmbiguities,
    closeMissingGaps,
    mitigateHighRisks,
    pullDeadlineForward,
    postponedReqId,
    actualAvgRisk,
    actualUnansweredP0,
  ]);

  const scoreDiff = simulated.readiness.adjustedScore - actualReadiness.adjustedScore;
  const riskDiff = simulated.simulatedAvgRisk - actualAvgRisk;

  const resetAll = () => {
    setAnswerP0(false);
    setResolveAmbiguities(false);
    setCloseMissingGaps(false);
    setMitigateHighRisks(false);
    setPullDeadlineForward(false);
    setPostponedReqId('');
  };

  return (
    <SpatialCard tiltIntensity="none" className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-[#FF7135]" />
            <h3 className="font-display text-base font-semibold text-[#F7F5EE]">
              What-If Project Readiness Simulator
            </h3>
          </div>
          <p className="mt-1 text-xs text-[#9A9E96]">
            Test hypothetical decisions in isolation without modifying saved project data.
            Forecasts are deterministic estimates, not guaranteed predictions.
          </p>
        </div>

        {hasAnyToggle && (
          <button
            type="button"
            onClick={resetAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#11130F] px-3 py-1.5 text-xs font-medium text-[#F7F5EE] hover:border-[#FF7135]/50 hover:text-[#FF7135]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to Actual State
          </button>
        )}
      </div>

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls */}
        <div className="space-y-2.5 lg:col-span-6">
          <p className="font-mono text-[11px] text-[#6E91B8]">SIMULATION SCENARIOS</p>

          {[
            {
              checked: answerP0,
              setChecked: setAnswerP0,
              label: `Answer all P0 blocking questions (${actualUnansweredP0} open)`,
            },
            {
              checked: resolveAmbiguities,
              setChecked: setResolveAmbiguities,
              label: `Lock in ambiguous requirement baselines (${brief.ambiguousRequirements.length})`,
            },
            {
              checked: closeMissingGaps,
              setChecked: setCloseMissingGaps,
              label: `Confirm missing technical specifications (${brief.missingRequirements.length})`,
            },
            {
              checked: mitigateHighRisks,
              setChecked: setMitigateHighRisks,
              label: 'Resolve high-severity scope risks',
            },
            {
              checked: pullDeadlineForward,
              setChecked: setPullDeadlineForward,
              label: 'Move launch deadline forward (timeline stress)',
            },
          ].map((item) => (
            <label
              key={item.label}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-white/[0.06] bg-[#050605] px-3 py-2 text-xs text-[#F7F5EE] hover:border-white/15"
            >
              <input
                type="checkbox"
                checked={item.checked}
                onChange={(e) => item.setChecked(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[#FF7135]"
              />
              <span>{item.label}</span>
            </label>
          ))}

          <div className="pt-1">
            <label
              htmlFor="sim-postpone-req"
              className="block text-[11px] text-[#9A9E96]"
            >
              Simulate postponing a requirement (Phase 2 deferral)
            </label>
            <select
              id="sim-postpone-req"
              value={postponedReqId}
              onChange={(e) => setPostponedReqId(e.target.value)}
              className="surface-well mt-1 w-full rounded-lg px-3 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
            >
              <option value="">None postponed</option>
              {brief.confirmedRequirements.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.reqCode || r.id} · {r.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Comparison Output */}
        <div className="rounded-xl border border-white/[0.08] bg-[#0B0E15] p-5 lg:col-span-6">
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
            <span className="font-mono text-[11px] text-[#FF7135]">
              CURRENT VS SIMULATED FORECAST
            </span>
            <span className="text-[11px] text-[#7B8290]">Isolated sandbox</span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4">
            <div className="rounded-lg border border-white/[0.06] bg-[#10141E] p-3.5">
              <p className="text-[11px] text-[#9A9E96]">Current Readiness</p>
              <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#F7F5EE]">
                {actualReadiness.adjustedScore}/100
              </p>
              <p className="mt-0.5 text-[11px] text-[#9A9E96]">
                {actualReadiness.verdict}
              </p>
            </div>

            <div className="rounded-lg border border-[#FF7135]/35 bg-[#11130F] p-3.5">
              <p className="text-[11px] text-[#FF7135]">Simulated Readiness (Est.)</p>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-semibold tabular-nums text-[#FF7135]">
                  {simulated.readiness.adjustedScore}/100
                </span>
                {scoreDiff !== 0 && (
                  <span
                    className={`font-mono text-xs font-medium ${
                      scoreDiff > 0 ? 'text-emerald-400' : 'text-[#E07A5F]'
                    }`}
                  >
                    {scoreDiff > 0 ? `+${scoreDiff}` : scoreDiff}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[#F7F5EE]">
                {simulated.readiness.verdict}
              </p>
            </div>
          </div>

          <div className="mt-4 space-y-2 border-t border-white/[0.06] pt-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#9A9E96]">Estimated Avg Scope Risk</span>
              <span className="font-mono tabular-nums text-[#F1EEE7]">
                {actualAvgRisk} → {simulated.simulatedAvgRisk}
                {riskDiff !== 0 && (
                  <span
                    className={`ml-1.5 ${
                      riskDiff < 0 ? 'text-emerald-400' : 'text-[#E07A5F]'
                    }`}
                  >
                    ({riskDiff > 0 ? `+${riskDiff}` : riskDiff})
                  </span>
                )}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[#9A9E96]">Unanswered P0 Questions</span>
              <span className="font-mono tabular-nums text-[#F1EEE7]">
                {actualUnansweredP0} → {simulated.simulatedP0Open}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-[#9A9E96]">Clarity / Completeness Est.</span>
              <span className="font-mono tabular-nums text-[#F1EEE7]">
                {simulated.readiness.breakdown.clarity} /{' '}
                {simulated.readiness.breakdown.completeness}
              </span>
            </div>

            {postponedReqId && (
              <div className="flex items-center justify-between text-amber-200">
                <span>Impacted Dependency Links</span>
                <span className="font-mono tabular-nums">
                  {simulated.affectedDependencies}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </SpatialCard>
  );
}
