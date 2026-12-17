import { useState } from 'react';
import {
  AlertCircle,
  Check,
  GitPullRequestArrow,
  Loader2,
  MessageSquarePlus,
  Sparkles,
  X,
} from 'lucide-react';
import { getFirebaseAuthHeaders } from '../../lib/firebase.ts';
import type {
  AnalysisBrief,
  ChangeImpactSeverity,
  ScopeChangeProposal,
} from '../../types/clarivo.ts';
import { SpatialCard } from '../SpatialCard.tsx';

interface ChangeImpactPanelProps {
  brief: AnalysisBrief;
  onAddProposal: (proposal: ScopeChangeProposal) => void;
  onAcceptProposal: (proposal: ScopeChangeProposal) => void;
  onRejectProposal: (proposalId: string) => void;
  onRequestClarification: (proposal: ScopeChangeProposal) => void;
}

const SEVERITY_BADGE: Record<ChangeImpactSeverity, string> = {
  Low: 'border-white/15 bg-[#141720] text-[#9A9E96]',
  Medium: 'border-[#FF7135]/40 bg-[#FF7135]/10 text-[#FF7135]',
  High: 'border-[#E07A5F]/45 bg-[#E07A5F]/15 text-[#F2A18D]',
  Critical: 'border-red-500/50 bg-red-500/15 text-red-200',
};

export function ChangeImpactPanel({
  brief,
  onAddProposal,
  onAcceptProposal,
  onRejectProposal,
  onRequestClarification,
}: ChangeImpactPanelProps) {
  const proposals = brief.changeProposals || [];
  const [targetReqId, setTargetReqId] = useState<string>('');
  const [proposedChange, setProposedChange] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allReqs = [
    ...brief.confirmedRequirements.map((r) => ({
      id: r.id,
      label: `${r.reqCode || r.id} · ${r.title}`,
    })),
    ...brief.ambiguousRequirements.map((r) => ({
      id: r.id,
      label: `${r.reqCode || r.id} · ${r.title} (Ambiguous)`,
    })),
  ];

  const handleAnalyzeChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (proposedChange.trim().length < 10) {
      setError('Please enter at least 10 characters describing the requested change.');
      return;
    }

    setIsAnalyzing(true);
    setError(null);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const response = await fetch('/api/change-impact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          brief,
          proposedChange: proposedChange.trim(),
          targetRequirementId: targetReqId || undefined,
        }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error || `Change analysis failed (${response.status}).`);
        return;
      }
      if (body?.proposal) {
        onAddProposal(body.proposal);
        setProposedChange('');
        setTargetReqId('');
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach Change Impact service.'
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <section aria-label="Scope change impact intelligence" className="space-y-6">
      <SpatialCard tiltIntensity="none" className="p-6">
        <div className="border-b border-white/[0.06] pb-4">
          <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
            Scope Change Impact Intelligence
          </h2>
          <p className="mt-0.5 text-xs text-[#9A9E96]">
            Evaluate a new client request or requirement modification against the approved
            scope before committing changes. Approved requirements are never modified until
            explicitly accepted.
          </p>
        </div>

        <form onSubmit={handleAnalyzeChange} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="sm:col-span-1">
              <label
                htmlFor="change-target-req"
                className="block text-xs font-medium text-[#B8C0CF]"
              >
                Target Requirement (optional)
              </label>
              <select
                id="change-target-req"
                value={targetReqId}
                onChange={(e) => setTargetReqId(e.target.value)}
                disabled={isAnalyzing}
                className="surface-well mt-1.5 w-full rounded-lg px-3 py-2.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
              >
                <option value="">General Scope Addition / New Request</option>
                {allReqs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label
                htmlFor="proposed-change-input"
                className="block text-xs font-medium text-[#B8C0CF]"
              >
                Proposed Client Change Request
              </label>
              <textarea
                id="proposed-change-input"
                rows={3}
                value={proposedChange}
                onChange={(e) => {
                  setProposedChange(e.target.value);
                  if (error) setError(null);
                }}
                disabled={isAnalyzing}
                placeholder='e.g. "In addition to domestic bank transfers, the platform must support international card payments in EUR and GBP with automated FX conversion."'
                className="surface-well mt-1.5 w-full rounded-xl p-3 text-sm text-[#F7F5EE] placeholder:text-[#5F6673] focus:border-[#FF7135] focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isAnalyzing || proposedChange.trim().length < 10}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-4 py-2 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_8px_20px_-6px_rgba(214,184,124,0.45)] transition-all hover:brightness-105 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Evaluating Impact...
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  Analyze Change Impact
                </>
              )}
            </button>
          </div>
        </form>
      </SpatialCard>

      {/* Proposals Feed */}
      {proposals.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/10 bg-[#0D1016] px-6 py-10 text-center">
          <GitPullRequestArrow className="mx-auto h-6 w-6 text-[#6E91B8]" />
          <p className="mt-2.5 text-sm font-medium text-[#F1EEE7]">
            No scope change proposals recorded yet
          </p>
          <p className="mt-1 text-xs text-[#9A9E96]">
            Submit a new client ask above to assess affected requirements, risks, and
            deliverables before accepting it into the brief.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {proposals.map((proposal) => (
            <SpatialCard key={proposal.id} tiltIntensity="none" className="p-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.06] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                        SEVERITY_BADGE[proposal.impactSeverity]
                      }`}
                    >
                      {proposal.impactSeverity} Impact
                    </span>
                    <span
                      className={`rounded border px-2 py-0.5 text-[11px] font-medium capitalize ${
                        proposal.status === 'accepted'
                          ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                          : proposal.status === 'rejected'
                            ? 'border-white/15 bg-[#171A22] text-[#9A9E96]'
                            : proposal.status === 'clarification_requested'
                              ? 'border-[#6E91B8]/40 bg-[#101A2B] text-[#9EC1E6]'
                              : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                      }`}
                    >
                      {proposal.status.replace('_', ' ')}
                    </span>
                    <span className="font-mono text-[11px] text-[#7B8290]">
                      {new Date(proposal.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="mt-2 text-sm font-medium text-[#F7F5EE]">
                    {proposal.impactSummary}
                  </p>
                </div>
              </div>

              {/* Comparison: Original Scope vs Proposed Change */}
              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="rounded-xl border border-white/[0.06] bg-[#0B0E14] p-4">
                  <p className="font-mono text-[11px] text-[#6E91B8]">ORIGINAL SCOPE</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#C9C5BC]">
                    {proposal.originalScopeSummary}
                  </p>
                </div>
                <div className="rounded-xl border border-[#FF7135]/30 bg-[#111520] p-4">
                  <p className="font-mono text-[11px] text-[#FF7135]">PROPOSED CHANGE</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#F1EEE7]">
                    {proposal.proposedChange}
                  </p>
                </div>
              </div>

              {/* Impact Breakdown */}
              <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="space-y-3">
                  <div>
                    <h4 className="text-xs font-semibold text-[#F1EEE7]">
                      Impacted Existing Requirements ({proposal.impactedRequirementDetails.length})
                    </h4>
                    {proposal.impactedRequirementDetails.length === 0 ? (
                      <p className="mt-1 text-xs text-[#7B8290]">
                        No existing approved requirements directly altered.
                      </p>
                    ) : (
                      <ul className="mt-1.5 space-y-1.5">
                        {proposal.impactedRequirementDetails.map((item, idx) => (
                          <li
                            key={idx}
                            className="rounded-lg border border-white/[0.05] bg-[#0C0F16] px-3 py-2 text-xs"
                          >
                            <span className="font-medium text-[#FF7135]">{item.title}</span>
                            <p className="mt-0.5 text-[#9A9E96]">{item.impactReason}</p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold text-[#F1EEE7]">
                      New Requirements Introduced ({proposal.newRequirements.length})
                    </h4>
                    <ul className="mt-1.5 space-y-1.5">
                      {proposal.newRequirements.map((req, idx) => (
                        <li
                          key={idx}
                          className="rounded-lg border border-white/[0.05] bg-[#0C0F16] px-3 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#F7F5EE]">{req.title}</span>
                            <span className="font-mono text-[10px] text-[#6E91B8]">
                              {req.priority}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[#9A9E96]">{req.description}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <h4 className="text-xs font-semibold text-[#F1EEE7]">
                      Newly Identified / Escalated Risks ({proposal.riskChanges.length})
                    </h4>
                    <ul className="mt-1.5 space-y-1.5">
                      {proposal.riskChanges.map((r, idx) => (
                        <li
                          key={idx}
                          className="rounded-lg border border-white/[0.05] bg-[#0C0F16] px-3 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#F2A18D]">{r.title}</span>
                            <span className="text-[10px] text-[#9A9E96]">
                              {r.severity} · {r.dimension}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[#9A9E96]">Mitigation: {r.mitigation}</p>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div>
                    <h4 className="text-xs font-semibold text-[#F1EEE7]">
                      Deliverables, Dependencies &amp; Timeline
                    </h4>
                    <div className="mt-1.5 space-y-2 rounded-lg border border-white/[0.05] bg-[#0C0F16] p-3 text-xs text-[#B6BCC8]">
                      <p>
                        <span className="font-medium text-[#F7F5EE]">Timeline &amp; Complexity: </span>
                        {proposal.timelineAndComplexityImpact}
                      </p>
                      {proposal.affectedDependencies.length > 0 && (
                        <p>
                          <span className="font-medium text-[#F7F5EE]">Dependencies: </span>
                          {proposal.affectedDependencies.join(' · ')}
                        </p>
                      )}
                      {proposal.deliverablesAffected.length > 0 && (
                        <ul className="space-y-1 border-t border-white/[0.05] pt-2">
                          {proposal.deliverablesAffected.map((d, idx) => (
                            <li key={idx}>
                              <span className="text-[#FF7135]">{d.title}:</span>{' '}
                              {d.modificationNeeded}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {proposal.recommendedActions.length > 0 && (
                <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0A0D13] p-3.5 text-xs">
                  <p className="font-medium text-[#FF7135]">Recommended Actions</p>
                  <ul className="mt-1.5 space-y-1 text-[#B6BCC8]">
                    {proposal.recommendedActions.map((act, idx) => (
                      <li key={idx}>• {act}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Explicit Owner Controls */}
              {proposal.status !== 'accepted' && proposal.status !== 'rejected' && (
                <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5 border-t border-white/[0.06] pt-4">
                  <button
                    type="button"
                    onClick={() => onRejectProposal(proposal.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#11130F] px-3 py-1.5 text-xs font-medium text-[#9A9E96] hover:border-[#E07A5F]/40 hover:text-[#F2A18D]"
                  >
                    <X className="h-3.5 w-3.5" />
                    Reject Change
                  </button>

                  {proposal.clarificationQuestions.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onRequestClarification(proposal)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#6E91B8]/40 bg-[#101A2B] px-3 py-1.5 text-xs font-medium text-[#9EC1E6] hover:border-[#6E91B8]/70"
                    >
                      <MessageSquarePlus className="h-3.5 w-3.5" />
                      Request Clarification ({proposal.clarificationQuestions.length})
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onAcceptProposal(proposal)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-3.5 py-1.5 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] hover:brightness-105"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Accept &amp; Apply Change
                  </button>
                </div>
              )}
            </SpatialCard>
          ))}
        </div>
      )}
    </section>
  );
}
