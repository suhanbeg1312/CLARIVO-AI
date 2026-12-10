import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  MessageSquare,
  ShieldCheck,
  X,
} from 'lucide-react';

interface SharedRequirementDTO {
  id: string;
  reqCode: string;
  title: string;
  description: string;
  priority: string;
  category: string;
}

interface SharedQuestionDTO {
  id: string;
  question: string;
  priority: string;
  targetStakeholder: string;
  context: string;
  answerNotes?: string;
}

interface SharedChangeProposalDTO {
  id: string;
  proposedChange: string;
  impactSummary: string;
  timelineAndComplexityImpact: string;
}

interface PortalDTO {
  token: string;
  projectTitle: string;
  clientName: string;
  executiveSummary: string;
  expiresAt: string;
  sharedRequirements: SharedRequirementDTO[];
  sharedQuestions: SharedQuestionDTO[];
  sharedChangeProposals: SharedChangeProposalDTO[];
  submission?: {
    reviewerName: string;
    reviewerEmail?: string;
    submittedAt: string;
    requirementDecisions: {
      id: string;
      decision: 'approved' | 'rejected' | 'needs_discussion';
      comment?: string;
    }[];
    questionAnswers: { id: string; answer: string }[];
    changeDecisions: {
      id: string;
      decision: 'approved' | 'rejected' | 'needs_discussion';
      comment?: string;
    }[];
    generalComment?: string;
  };
}

interface ClientPortalViewProps {
  token: string;
}

export function ClientPortalView({ token }: ClientPortalViewProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [portal, setPortal] = useState<PortalDTO | null>(null);

  const [reviewerName, setReviewerName] = useState('');
  const [reviewerEmail, setReviewerEmail] = useState('');
  const [reqDecisions, setReqDecisions] = useState<
    Record<string, { decision: 'approved' | 'rejected' | 'needs_discussion'; comment: string }>
  >({});
  const [questionAnswers, setQuestionAnswers] = useState<Record<string, string>>({});
  const [changeDecisions, setChangeDecisions] = useState<
    Record<string, { decision: 'approved' | 'rejected' | 'needs_discussion'; comment: string }>
  >({});
  const [generalComment, setGeneralComment] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadPortal = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/portal/${encodeURIComponent(token)}`);
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          if (active) {
            setError(
              body?.error ||
                'This client review link is invalid, expired, or has been revoked.'
            );
          }
          return;
        }
        if (active && body?.portal) {
          const dto = body.portal as PortalDTO;
          setPortal(dto);

          const initReq: typeof reqDecisions = {};
          dto.sharedRequirements.forEach((r) => {
            const prev = dto.submission?.requirementDecisions.find((d) => d.id === r.id);
            initReq[r.id] = {
              decision: prev?.decision || 'approved',
              comment: prev?.comment || '',
            };
          });
          setReqDecisions(initReq);

          const initQ: Record<string, string> = {};
          dto.sharedQuestions.forEach((q) => {
            const prev = dto.submission?.questionAnswers.find((a) => a.id === q.id);
            initQ[q.id] = prev?.answer ?? q.answerNotes ?? '';
          });
          setQuestionAnswers(initQ);

          const initChg: typeof changeDecisions = {};
          dto.sharedChangeProposals.forEach((c) => {
            const prev = dto.submission?.changeDecisions.find((d) => d.id === c.id);
            initChg[c.id] = {
              decision: prev?.decision || 'needs_discussion',
              comment: prev?.comment || '',
            };
          });
          setChangeDecisions(initChg);

          if (dto.submission) {
            setReviewerName(dto.submission.reviewerName);
            setReviewerEmail(dto.submission.reviewerEmail || '');
            setGeneralComment(dto.submission.generalComment || '');
            setSubmittedAt(dto.submission.submittedAt);
          }
        }
      } catch {
        if (active) setError('Unable to reach CLARIVO review service.');
      } finally {
        if (active) setLoading(false);
      }
    };
    void loadPortal();
    return () => {
      active = false;
    };
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!portal) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/portal/${encodeURIComponent(token)}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reviewerName,
          reviewerEmail,
          requirementDecisions: portal.sharedRequirements.map((r) => ({
            id: r.id,
            decision: reqDecisions[r.id]?.decision || 'needs_discussion',
            comment: reqDecisions[r.id]?.comment || '',
          })),
          questionAnswers: portal.sharedQuestions.map((q) => ({
            id: q.id,
            answer: questionAnswers[q.id] || '',
          })),
          changeDecisions: portal.sharedChangeProposals.map((c) => ({
            id: c.id,
            decision: changeDecisions[c.id]?.decision || 'needs_discussion',
            comment: changeDecisions[c.id]?.comment || '',
          })),
          generalComment,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setSubmitError(body?.error || 'Could not submit your feedback.');
        return;
      }
      setSubmittedAt(body?.submission?.submittedAt || new Date().toISOString());
    } catch {
      setSubmitError('Network error while submitting feedback.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090A0D] text-[#F4F1EA]">
      <header className="border-b border-white/[0.08] bg-[#0B0D12]">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-5 py-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-[#D6B87C]" />
            <span className="font-display text-base font-semibold tracking-wider text-[#F4F1EA]">
              CLARIVO
            </span>
            <span className="text-xs text-[#8C93A0]">· Client Scope Review</span>
          </div>
          {portal && (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#8C93A0]">
              <Clock className="h-3.5 w-3.5 text-[#D6B87C]" />
              Expires {new Date(portal.expiresAt).toLocaleDateString()}
            </span>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-5 py-8">
        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-[#101217] py-16 text-sm text-[#9BA1AC]">
            <Loader2 className="h-4 w-4 animate-spin text-[#D6B87C]" />
            Verifying client review link...
          </div>
        ) : error || !portal ? (
          <div className="rounded-xl border border-red-500/30 bg-[#11131A] p-8 text-center">
            <AlertTriangle className="mx-auto h-8 w-8 text-amber-300" />
            <h1 className="mt-3 font-display text-xl font-semibold text-[#F4F1EA]">
              Review Link Unavailable
            </h1>
            <p className="mx-auto mt-2 max-w-md text-sm text-[#9BA1AC]">
              {error || 'This link has expired or been revoked.'}
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-7">
            <section className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6">
              <p className="text-xs font-medium text-[#D6B87C]">{portal.clientName}</p>
              <h1 className="mt-1 font-display text-2xl font-semibold text-[#F4F1EA]">
                {portal.projectTitle}
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-[#C9C5BC]">
                {portal.executiveSummary}
              </p>

              {submittedAt && (
                <div className="mt-4 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>
                    Feedback recorded on {new Date(submittedAt).toLocaleString()}. You may
                    update and re-submit while this link remains active.
                  </span>
                </div>
              )}
            </section>

            {portal.sharedRequirements.length > 0 && (
              <section className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6">
                <h2 className="font-display text-lg font-semibold text-[#F4F1EA]">
                  Proposed Requirements Sign-Off
                </h2>
                <p className="mt-1 text-xs text-[#8C93A0]">
                  Confirm whether each requirement matches your expectations or requires
                  further discussion.
                </p>

                <div className="mt-4 divide-y divide-white/[0.06]">
                  {portal.sharedRequirements.map((req) => {
                    const state = reqDecisions[req.id] || {
                      decision: 'approved',
                      comment: '',
                    };
                    return (
                      <div key={req.id} className="py-4 space-y-3">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono font-semibold text-[#D6B87C]">
                                {req.reqCode}
                              </span>
                              <span className="text-[#8C93A0]">· {req.priority}</span>
                              <span className="text-[#8C93A0]">· {req.category}</span>
                            </div>
                            <h3 className="mt-1 text-sm font-medium text-[#F4F1EA]">
                              {req.title}
                            </h3>
                            <p className="mt-1 text-xs leading-relaxed text-[#A3A9B5]">
                              {req.description}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {(
                              [
                                { id: 'approved', label: 'Approve', icon: Check },
                                {
                                  id: 'needs_discussion',
                                  label: 'Discuss',
                                  icon: MessageSquare,
                                },
                                { id: 'rejected', label: 'Decline', icon: X },
                              ] as const
                            ).map((btn) => {
                              const Icon = btn.icon;
                              const active = state.decision === btn.id;
                              return (
                                <button
                                  key={btn.id}
                                  type="button"
                                  onClick={() =>
                                    setReqDecisions((prev) => ({
                                      ...prev,
                                      [req.id]: { ...state, decision: btn.id },
                                    }))
                                  }
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                                    active
                                      ? btn.id === 'approved'
                                        ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                                        : btn.id === 'rejected'
                                          ? 'border-red-400/50 bg-red-500/20 text-red-200'
                                          : 'border-[#D6B87C]/60 bg-[#D6B87C]/15 text-[#D6B87C]'
                                      : 'border-white/10 bg-[#14171D] text-[#9BA1AC] hover:text-[#F4F1EA]'
                                  }`}
                                >
                                  <Icon className="h-3 w-3" />
                                  {btn.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <input
                          type="text"
                          value={state.comment}
                          onChange={(e) =>
                            setReqDecisions((prev) => ({
                              ...prev,
                              [req.id]: { ...state, comment: e.target.value },
                            }))
                          }
                          placeholder="Optional note or clarification..."
                          className="w-full rounded-lg border border-white/[0.08] bg-[#0B0D12] px-3 py-1.5 text-xs text-[#F4F1EA] placeholder:text-[#636A77] focus:border-[#D6B87C] focus:outline-none"
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {portal.sharedQuestions.length > 0 && (
              <section className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6">
                <h2 className="font-display text-lg font-semibold text-[#F4F1EA]">
                  Clarification Questions
                </h2>
                <p className="mt-1 text-xs text-[#8C93A0]">
                  Please provide brief answers so the delivery team can finalize scope.
                </p>
                <div className="mt-4 space-y-4">
                  {portal.sharedQuestions.map((q) => (
                    <div
                      key={q.id}
                      className="rounded-xl border border-white/[0.06] bg-[#0C0E14] p-4"
                    >
                      <div className="flex items-center gap-2 text-[11px] text-[#8C93A0]">
                        <span className="font-mono font-semibold text-[#D6B87C]">
                          {q.priority}
                        </span>
                        <span>· {q.targetStakeholder}</span>
                      </div>
                      <p className="mt-1 text-sm font-medium text-[#F4F1EA]">{q.question}</p>
                      <p className="mt-1 text-xs text-[#8C93A0]">{q.context}</p>
                      <textarea
                        rows={2}
                        value={questionAnswers[q.id] || ''}
                        onChange={(e) =>
                          setQuestionAnswers((prev) => ({
                            ...prev,
                            [q.id]: e.target.value,
                          }))
                        }
                        placeholder="Your answer..."
                        className="mt-2.5 w-full rounded-lg border border-white/[0.08] bg-[#10131B] p-2.5 text-xs text-[#F4F1EA] placeholder:text-[#636A77] focus:border-[#D6B87C] focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}

            {portal.sharedChangeProposals.length > 0 && (
              <section className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6">
                <h2 className="font-display text-lg font-semibold text-[#F4F1EA]">
                  Scope Change Proposals
                </h2>
                <div className="mt-4 space-y-4">
                  {portal.sharedChangeProposals.map((chg) => {
                    const state = changeDecisions[chg.id] || {
                      decision: 'needs_discussion',
                      comment: '',
                    };
                    return (
                      <div
                        key={chg.id}
                        className="rounded-xl border border-white/[0.06] bg-[#0C0E14] p-4 space-y-2.5"
                      >
                        <p className="text-sm font-medium text-[#F4F1EA]">
                          {chg.proposedChange}
                        </p>
                        <p className="text-xs text-[#B6BCC8]">{chg.impactSummary}</p>
                        <p className="text-xs text-[#D6B87C]">
                          Timeline &amp; Complexity: {chg.timelineAndComplexityImpact}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {(['approved', 'needs_discussion', 'rejected'] as const).map(
                            (dec) => (
                              <button
                                key={dec}
                                type="button"
                                onClick={() =>
                                  setChangeDecisions((prev) => ({
                                    ...prev,
                                    [chg.id]: { ...state, decision: dec },
                                  }))
                                }
                                className={`rounded-lg border px-2.5 py-1 text-xs capitalize ${
                                  state.decision === dec
                                    ? 'border-[#D6B87C] bg-[#D6B87C]/15 text-[#D6B87C]'
                                    : 'border-white/10 text-[#9BA1AC]'
                                }`}
                              >
                                {dec.replace('_', ' ')}
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <section className="rounded-2xl border border-white/[0.08] bg-[#101217] p-6 space-y-4">
              <h2 className="font-display text-base font-semibold text-[#F4F1EA]">
                Submit Sign-Off
              </h2>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-[#8C93A0]">Your Name *</label>
                  <input
                    type="text"
                    required
                    value={reviewerName}
                    onChange={(e) => setReviewerName(e.target.value)}
                    placeholder="e.g. Alex Rivera"
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#0B0D12] px-3 py-2 text-xs text-[#F4F1EA] focus:border-[#D6B87C] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#8C93A0]">
                    Email (optional)
                  </label>
                  <input
                    type="email"
                    value={reviewerEmail}
                    onChange={(e) => setReviewerEmail(e.target.value)}
                    placeholder="alex@company.com"
                    className="mt-1 w-full rounded-lg border border-white/10 bg-[#0B0D12] px-3 py-2 text-xs text-[#F4F1EA] focus:border-[#D6B87C] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#8C93A0]">
                  Additional Comments
                </label>
                <textarea
                  rows={2}
                  value={generalComment}
                  onChange={(e) => setGeneralComment(e.target.value)}
                  placeholder="Any final alignment notes..."
                  className="mt-1 w-full rounded-lg border border-white/10 bg-[#0B0D12] p-2.5 text-xs text-[#F4F1EA] focus:border-[#D6B87C] focus:outline-none"
                />
              </div>

              {submitError && (
                <p className="text-xs text-red-300">{submitError}</p>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-b from-[#E2C68D] to-[#C8A665] px-5 py-2.5 text-xs font-semibold text-[#090A0D] hover:brightness-105 disabled:opacity-50"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Submitting...
                    </>
                  ) : (
                    'Submit Client Review'
                  )}
                </button>
              </div>
            </section>
          </form>
        )}
      </main>
    </div>
  );
}
