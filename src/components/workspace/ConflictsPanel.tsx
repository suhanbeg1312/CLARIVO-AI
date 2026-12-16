import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  AnalysisBrief,
  BriefConflict,
  ConflictResolutionStatus,
} from '../../types/clarivo.ts';
import { SpatialCard } from '../SpatialCard.tsx';

interface ConflictsPanelProps {
  rawInput: string;
  brief: AnalysisBrief;
  onUpdateConflict: (conflictId: string, patch: Partial<BriefConflict>) => void;
  onReplaceConflicts: (conflicts: BriefConflict[]) => void;
  onRequestClarification: (conflict: BriefConflict) => void;
  onInspectEvidence: (quote: string) => void;
}

const STATUS_LABELS: Record<
  ConflictResolutionStatus,
  { label: string; className: string }
> = {
  unresolved: {
    label: 'Unresolved',
    className: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
  },
  genuine_conflict: {
    label: 'Genuine Conflict',
    className: 'border-[#E07A5F]/45 bg-[#E07A5F]/15 text-[#F2A18D]',
  },
  not_a_conflict: {
    label: 'Not a Conflict',
    className: 'border-white/15 bg-[#171A22] text-[#9A9E96]',
  },
  clarification_requested: {
    label: 'Clarification Sent',
    className: 'border-[#6E91B8]/40 bg-[#101A2B] text-[#9EC1E6]',
  },
  resolved: {
    label: 'Resolved Manually',
    className: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
  },
};

export function ConflictsPanel({
  rawInput,
  brief,
  onUpdateConflict,
  onReplaceConflicts,
  onRequestClarification,
  onInspectEvidence,
}: ConflictsPanelProps) {
  const conflicts = brief.conflicts || [];
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolutionDraft, setResolutionDraft] = useState('');

  const reqLookup = new Map<string, string>();
  brief.confirmedRequirements.forEach((r) =>
    reqLookup.set(r.id, `${r.reqCode || r.id}: ${r.title}`)
  );
  brief.ambiguousRequirements.forEach((r) =>
    reqLookup.set(r.id, `${r.reqCode || r.id}: ${r.title}`)
  );
  brief.missingRequirements.forEach((r) =>
    reqLookup.set(r.id, `${r.reqCode || r.id}: ${r.title}`)
  );

  const handleRunConflictScan = async () => {
    setIsScanning(true);
    setScanError(null);
    try {
      const response = await fetch('/api/conflicts/detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawInput, brief }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setScanError(
          body?.error || `Conflict scan failed (status ${response.status}).`
        );
        return;
      }
      if (Array.isArray(body?.conflicts)) {
        onReplaceConflicts(body.conflicts);
      }
    } catch (err) {
      setScanError(
        err instanceof Error ? err.message : 'Unable to reach conflict detection service.'
      );
    } finally {
      setIsScanning(false);
    }
  };

  return (
    <section aria-label="Contradiction and conflict intelligence" className="space-y-6">
      <SpatialCard tiltIntensity="none" className="p-6">
        <div className="flex flex-col gap-4 border-b border-white/[0.06] pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
              Contradiction &amp; Conflict Detection
            </h2>
            <p className="mt-0.5 text-xs text-[#9A9E96]">
              Flags competing client constraints and logical contradictions while distinguishing
              requirements that can coexist under conditional scoping.
            </p>
          </div>

          <button
            type="button"
            disabled={isScanning}
            onClick={handleRunConflictScan}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#12141A] px-3.5 py-2 text-xs font-medium text-[#F7F5EE] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-[#FF7135]/60 hover:text-[#FF7135] active:scale-[0.98] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {isScanning ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF7135]" />
                Scanning Brief...
              </>
            ) : (
              <>
                <RefreshCw className="h-3.5 w-3.5 text-[#FF7135]" />
                Scan Brief for Conflicts
              </>
            )}
          </button>
        </div>

        {scanError && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{scanError}</span>
          </div>
        )}

        {conflicts.length === 0 ? (
          <div className="py-12 text-center">
            <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-400/80" />
            <h3 className="mt-3 font-display text-sm font-semibold text-[#F7F5EE]">
              No unresolved contradictions detected
            </h3>
            <p className="mx-auto mt-1 max-w-md text-xs text-[#9A9E96]">
              Run a Conflict Scan anytime after editing requirements or reviewing older saved
              briefs to verify competing constraints.
            </p>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {conflicts.map((conflict) => {
              const badge = STATUS_LABELS[conflict.resolutionStatus];
              const isResolving = resolvingId === conflict.id;

              return (
                <div
                  key={conflict.id}
                  className="rounded-xl border border-white/[0.08] bg-[#050605]/90 p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium ${
                            conflict.severity === 'Critical' || conflict.severity === 'High'
                              ? 'border-[#E07A5F]/40 bg-[#E07A5F]/15 text-[#F2A18D]'
                              : 'border-[#FF7135]/35 bg-[#FF7135]/10 text-[#FF7135]'
                          }`}
                        >
                          <ShieldAlert className="h-3 w-3" />
                          {conflict.severity} Severity
                        </span>

                        <span className={`rounded border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}>
                          {badge.label}
                        </span>

                        {conflict.coexistencePossible && (
                          <span className="rounded border border-[#6E91B8]/35 bg-[#101A2B]/80 px-2 py-0.5 text-[11px] text-[#9EC1E6]">
                            May coexist under conditional roles
                          </span>
                        )}
                      </div>

                      <h3 className="mt-2 font-display text-base font-semibold text-[#F7F5EE]">
                        {conflict.title}
                      </h3>
                    </div>
                  </div>

                  {/* Side-by-side Competing Statements */}
                  <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-white/[0.06] bg-[#111520] p-3.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#6E91B8]">
                        <span>STATEMENT A</span>
                        <span className={conflict.quoteAVerified === false ? 'text-amber-300' : 'text-emerald-300'}>
                          {conflict.quoteAVerified === false ? 'Needs Review' : 'Source Verified'}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs font-medium text-[#F1EEE7]">
                        {conflict.statementA}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#9A9E96]">
                        <span className="italic">&ldquo;{conflict.quoteA}&rdquo;</span>
                        <button
                          type="button"
                          onClick={() => onInspectEvidence(conflict.quoteA)}
                          className="text-[11px] font-medium text-[#FF7135] hover:underline"
                        >
                          Verify in source
                        </button>
                      </div>
                    </div>

                    <div className="rounded-lg border border-white/[0.06] bg-[#111520] p-3.5">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#9B91C8]">
                        <span>STATEMENT B</span>
                        <span className={conflict.quoteBVerified === false ? 'text-amber-300' : 'text-emerald-300'}>
                          {conflict.quoteBVerified === false ? 'Needs Review' : 'Source Verified'}
                        </span>
                      </div>
                      <p className="mt-1.5 text-xs font-medium text-[#F1EEE7]">
                        {conflict.statementB}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#9A9E96]">
                        <span className="italic">&ldquo;{conflict.quoteB}&rdquo;</span>
                        <button
                          type="button"
                          onClick={() => onInspectEvidence(conflict.quoteB)}
                          className="text-[11px] font-medium text-[#FF7135] hover:underline"
                        >
                          Verify in source
                        </button>
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-[#B6BCC8]">
                    <span className="font-medium text-[#F7F5EE]">Conflict Analysis: </span>
                    {conflict.explanation}
                  </p>

                  {conflict.relatedRequirementIds.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-[#7B8290]">Related:</span>
                      {conflict.relatedRequirementIds.map((rid) => (
                        <span
                          key={rid}
                          className="rounded border border-white/10 bg-[#141720] px-2 py-0.5 font-mono text-[11px] text-[#FF7135]"
                        >
                          {reqLookup.get(rid) || rid}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="mt-3 rounded-lg border border-white/[0.06] bg-[#0A0C12] px-3.5 py-2.5 text-xs text-[#F7F5EE]">
                    <span className="font-medium text-[#FF7135]">
                      Suggested Client Question:{' '}
                    </span>
                    {conflict.suggestedQuestion}
                  </div>

                  {conflict.resolutionNotes && !isResolving && (
                    <div className="mt-2.5 rounded-lg border border-emerald-500/25 bg-emerald-500/5 px-3.5 py-2 text-xs text-emerald-200">
                      Resolution Note: {conflict.resolutionNotes}
                    </div>
                  )}

                  {isResolving && (
                    <div className="mt-3 space-y-2 rounded-lg border border-[#FF7135]/35 bg-[#11141C] p-3">
                      <textarea
                        rows={2}
                        value={resolutionDraft}
                        onChange={(e) => setResolutionDraft(e.target.value)}
                        placeholder="Record how this conflict was resolved (e.g., Guest catalog browsing allowed without auth; checkout & admin require MFA)..."
                        className="surface-well w-full rounded-lg p-2.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setResolvingId(null)}
                          className="px-2.5 py-1 text-xs text-[#9A9E96] hover:text-[#F7F5EE]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateConflict(conflict.id, {
                              resolutionStatus: 'resolved',
                              resolutionNotes:
                                resolutionDraft.trim() || 'Resolved during engineering review.',
                            });
                            setResolvingId(null);
                          }}
                          className="rounded-md bg-[#FF7135] px-3 py-1 text-xs font-semibold text-[#080908]"
                        >
                          Mark Resolved
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.05] pt-3">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConflict(conflict.id, {
                          resolutionStatus: 'genuine_conflict',
                        })
                      }
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        conflict.resolutionStatus === 'genuine_conflict'
                          ? 'border-[#E07A5F]/50 bg-[#E07A5F]/15 text-[#F2A18D]'
                          : 'border-white/10 bg-[#11130F] text-[#B6BCC8] hover:border-white/20 hover:text-[#F7F5EE]'
                      }`}
                    >
                      <AlertTriangle className="h-3 w-3" />
                      Genuine Conflict
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConflict(conflict.id, {
                          resolutionStatus: 'not_a_conflict',
                        })
                      }
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        conflict.resolutionStatus === 'not_a_conflict'
                          ? 'border-white/25 bg-[#1D212B] text-[#F7F5EE]'
                          : 'border-white/10 bg-[#11130F] text-[#B6BCC8] hover:border-white/20 hover:text-[#F7F5EE]'
                      }`}
                    >
                      <X className="h-3 w-3" />
                      Not a Conflict
                    </button>

                    <button
                      type="button"
                      onClick={() => onRequestClarification(conflict)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#6E91B8]/35 bg-[#101A2B]/80 px-2.5 py-1 text-[11px] font-medium text-[#9EC1E6] transition-colors hover:border-[#6E91B8]/60"
                    >
                      <MessageSquarePlus className="h-3 w-3" />
                      Add to Client Questions
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setResolvingId(conflict.id);
                        setResolutionDraft(conflict.resolutionNotes || '');
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20"
                    >
                      <Check className="h-3 w-3" />
                      Resolve Manually
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </SpatialCard>
    </section>
  );
}
