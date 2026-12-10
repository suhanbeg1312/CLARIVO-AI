import { useMemo, useState } from 'react';
import { ArrowRight, Check, MessageSquareText, RotateCcw, ShieldAlert } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { LANDING_DEMO_PROJECT } from '../../lib/landingDemoData.ts';
import { computeLiveReadiness } from '../../lib/readiness.ts';
import { SpatialCard } from '../SpatialCard.tsx';

type DemoTab = 'overview' | 'requirements' | 'risks' | 'questions';

interface InteractiveDemoSectionProps {
  onStartAnalyzing: () => void;
}

export function InteractiveDemoSection({
  onStartAnalyzing,
}: InteractiveDemoSectionProps) {
  const [activeTab, setActiveTab] = useState<DemoTab>('overview');
  const [approvedIds, setApprovedIds] = useState<Record<string, boolean>>({});
  const [answeredQuestionIds, setAnsweredQuestionIds] = useState<
    Record<string, boolean>
  >({ 'demo-q-1': true });
  const shouldReduceMotion = useReducedMotion();

  const demoBrief = useMemo(() => {
    const base = LANDING_DEMO_PROJECT.brief;
    return {
      ...base,
      confirmedRequirements: base.confirmedRequirements.map((r) =>
        approvedIds[r.id] ? { ...r, status: 'approved' as const } : r
      ),
      ambiguousRequirements: base.ambiguousRequirements.map((a) =>
        approvedIds[a.id] ? { ...a, status: 'approved' as const } : a
      ),
      missingRequirements: base.missingRequirements.map((m) =>
        approvedIds[m.id] ? { ...m, status: 'approved' as const } : m
      ),
      prioritisedQuestions: base.prioritisedQuestions.map((q) => {
        const hasDemoAnswer = answeredQuestionIds[q.id];
        if (!hasDemoAnswer) {
          return { ...q, answerNotes: undefined };
        }
        return {
          ...q,
          status: 'approved' as const,
          answerNotes:
            q.answerNotes ||
            'Sample client sign-off: Confirmed SOC 2 Type II audit trail and hardware-key MFA for transfers above $50,000.',
        };
      }),
      scopeRisks: base.scopeRisks.map((r) =>
        approvedIds[r.id] ? { ...r, status: 'approved' as const } : r
      ),
    };
  }, [approvedIds, answeredQuestionIds]);

  const liveReadiness = useMemo(() => computeLiveReadiness(demoBrief), [demoBrief]);

  const toggleItemApproval = (id: string) => {
    setApprovedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleQuestionResponse = (id: string) => {
    setAnsweredQuestionIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const resetDemo = () => {
    setApprovedIds({});
    setAnsweredQuestionIds({ 'demo-q-1': true });
  };

  return (
    <SpatialCard tiltIntensity="none" className="overflow-hidden p-5 sm:p-8">
      {/* Demo Bar Header */}
      <div className="flex flex-col gap-4 border-b border-white/[0.06] pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#8C93A0]">
            <span className="font-medium text-[#D6B87C]">
              Interactive Local Demonstration
            </span>
            <span aria-hidden="true">·</span>
            <span>{demoBrief.clientName}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-[#E5E0D5]">
              Readiness {liveReadiness.adjustedScore}/100
              {liveReadiness.delta > 0 && ` (+${liveReadiness.delta})`}
            </span>
          </div>
          <h3 className="mt-1 font-display text-xl font-semibold text-[#F4F1EA]">
            {demoBrief.projectTitle}
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={resetDemo}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#12141A] px-3 py-1.5 text-xs font-medium text-[#9BA1AC] transition-colors hover:border-white/20 hover:text-[#F4F1EA] whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Demo
          </button>
          <button
            type="button"
            onClick={onStartAnalyzing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#E2C68D] to-[#C8A665] px-3.5 py-1.5 text-xs font-semibold text-[#090A0D] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] transition-all hover:brightness-105 active:scale-[0.98] whitespace-nowrap shrink-0"
          >
            Analyze Your Own Brief
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <nav
          aria-label="Demonstration sections"
          className="surface-well flex flex-wrap items-center gap-1 rounded-xl p-1"
        >
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'requirements', label: 'Requirements' },
              { id: 'risks', label: 'Scope Risks' },
              { id: 'questions', label: 'Client Questions' },
            ] as { id: DemoTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'bg-gradient-to-b from-[#E2C68D] to-[#C8A665] text-[#090A0D] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]'
                  : 'text-[#9BA1AC] hover:text-[#F4F1EA]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <span className="text-xs text-[#7B8290]">
          Uses sample data locally — no API calls made.
        </span>
      </div>

      {/* Tab Content */}
      <div className="mt-6">
        <AnimatePresence mode="wait">
          {activeTab === 'overview' && (
            <motion.div
              key="demo-overview"
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="grid grid-cols-1 gap-6 lg:grid-cols-12"
            >
              <div className="space-y-4 lg:col-span-7">
                <div>
                  <h4 className="text-xs font-medium text-[#D6B87C]">
                    Executive Brief
                  </h4>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#C9C5BC]">
                    {demoBrief.executiveSummary}
                  </p>
                </div>

                <div className="border-t border-white/[0.06] pt-4">
                  <h4 className="text-xs font-medium text-[#D6B87C]">
                    Project Objectives
                  </h4>
                  <ul className="mt-2 space-y-1.5 text-xs text-[#D5D1C8]">
                    {demoBrief.projectObjectives.map((obj, idx) => (
                      <li key={idx} className="leading-relaxed">
                        <span className="font-mono text-[#7B8290]">
                          {String(idx + 1).padStart(2, '0')}.
                        </span>{' '}
                        {obj}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="grid grid-cols-1 gap-4 border-t border-white/[0.06] pt-4 sm:grid-cols-2">
                  <div>
                    <h4 className="text-xs font-medium text-[#D6B87C]">In Scope</h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#B6BCC8]">
                      {demoBrief.inScope.map((item, i) => (
                        <li key={i}>— {item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4 className="text-xs font-medium text-[#8C93A0]">
                      Out of Scope / Phase 2
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-xs text-[#8C93A0]">
                      {demoBrief.outOfScope.map((item, i) => (
                        <li key={i}>— {item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              <div className="space-y-4 rounded-xl border border-white/[0.06] bg-[#0E1015] p-5 lg:col-span-5">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-medium text-[#E5E0D5]">
                    Live Readiness Breakdown
                  </span>
                  <span className="font-mono text-lg font-semibold tabular-nums text-[#D6B87C]">
                    {liveReadiness.adjustedScore}/100
                  </span>
                </div>

                <p className="text-xs leading-relaxed text-[#8C93A0]">
                  {demoBrief.readinessRationale}
                </p>

                <div className="space-y-3 pt-1">
                  {[
                    { label: 'Clarity', value: liveReadiness.breakdown.clarity },
                    { label: 'Completeness', value: liveReadiness.breakdown.completeness },
                    { label: 'Feasibility', value: liveReadiness.breakdown.feasibility },
                    { label: 'Alignment', value: liveReadiness.breakdown.alignment },
                  ].map((m) => (
                    <div key={m.label}>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#9BA1AC]">{m.label}</span>
                        <span className="font-mono tabular-nums text-[#E5E0D5]">
                          {m.value}/100
                        </span>
                      </div>
                      <div className="surface-well mt-1 h-1.5 overflow-hidden rounded-full">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#B8985B] to-[#E3C88E] transition-all duration-300"
                          style={{ width: `${m.value}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'requirements' && (
            <motion.div
              key="demo-reqs"
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-3"
            >
              {demoBrief.confirmedRequirements.map((req) => {
                const isApproved = req.status === 'approved';
                return (
                  <div
                    key={req.id}
                    className="flex flex-col gap-3 rounded-xl border border-white/[0.06] bg-[#0E1015] p-4 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#8C93A0]">
                        <span className="font-medium text-[#E5E0D5]">
                          {req.priority}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{req.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className={isApproved ? 'text-emerald-400' : 'text-[#D6B87C]'}>
                          {isApproved ? 'Approved' : 'Pending Review'}
                        </span>
                      </div>
                      <h4 className="mt-1 text-sm font-semibold text-[#F4F1EA]">
                        {req.title}
                      </h4>
                      <p className="mt-1 text-xs leading-relaxed text-[#A3A9B5]">
                        {req.description}
                      </p>
                      <p className="mt-2 text-xs italic text-[#8C93A0]">
                        Evidence: &ldquo;{req.evidenceQuote}&rdquo;
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleItemApproval(req.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isApproved
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                          : 'border-white/10 bg-[#14171D] text-[#D5D1C8] hover:border-[#D6B87C]/50 hover:text-[#D6B87C]'
                      }`}
                    >
                      <Check className="h-3.5 w-3.5" />
                      {isApproved ? 'Approved' : 'Approve'}
                    </button>
                  </div>
                );
              })}
            </motion.div>
          )}

          {activeTab === 'risks' && (
            <motion.div
              key="demo-risks"
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="grid grid-cols-1 gap-4 md:grid-cols-3"
            >
              {demoBrief.scopeRisks.map((risk) => (
                <div
                  key={risk.id}
                  className="flex flex-col justify-between rounded-xl border border-white/[0.06] bg-[#0E1015] p-4"
                >
                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#8C93A0]">{risk.dimension}</span>
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          risk.severity === 'High'
                            ? 'text-[#E07A5F]'
                            : 'text-[#D6B87C]'
                        }`}
                      >
                        <ShieldAlert className="h-3.5 w-3.5" />
                        {risk.severity}
                      </span>
                    </div>
                    <h4 className="mt-2 text-sm font-semibold text-[#F4F1EA]">
                      {risk.title}
                    </h4>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#A3A9B5]">
                      Mitigation: {risk.mitigation}
                    </p>
                  </div>
                  <p className="mt-3 border-t border-white/[0.06] pt-2.5 text-[11px] italic text-[#7B8290]">
                    &ldquo;{risk.evidenceQuote}&rdquo;
                  </p>
                </div>
              ))}
            </motion.div>
          )}

          {activeTab === 'questions' && (
            <motion.div
              key="demo-questions"
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              className="space-y-3"
            >
              {demoBrief.prioritisedQuestions.map((q) => {
                const isAnswered = Boolean(q.answerNotes);
                return (
                  <div
                    key={q.id}
                    className="rounded-xl border border-white/[0.06] bg-[#0E1015] p-4"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#8C93A0]">
                          <span className="font-mono font-semibold text-[#E07A5F]">
                            {q.priority}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>Ask {q.targetStakeholder}</span>
                          <span aria-hidden="true">·</span>
                          <span className={isAnswered ? 'text-emerald-400' : 'text-[#D6B87C]'}>
                            {isAnswered ? 'Response Logged' : 'Awaiting Client'}
                          </span>
                        </div>
                        <h4 className="mt-1 text-sm font-medium text-[#F4F1EA]">
                          {q.question}
                        </h4>
                        <p className="mt-1 text-xs text-[#9BA1AC]">{q.context}</p>
                        {q.answerNotes && (
                          <p className="mt-2.5 rounded-lg border border-white/[0.06] bg-[#14171D] px-3 py-2 text-xs text-[#D6B87C]">
                            Client response: {q.answerNotes}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleQuestionResponse(q.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#14171D] px-3 py-1.5 text-xs font-medium text-[#D5D1C8] transition-colors hover:border-[#D6B87C]/50 hover:text-[#D6B87C] whitespace-nowrap shrink-0"
                      >
                        <MessageSquareText className="h-3.5 w-3.5" />
                        {isAnswered ? 'Clear Sample Answer' : 'Simulate Answer'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </SpatialCard>
  );
}
