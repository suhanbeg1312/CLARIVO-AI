import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  evaluateEditedEvidence,
  findRelatedRequirementIdsForConstraint,
  resolveRequirementInfo,
  resolveRequirementLabel,
  verifyQuoteMatch,
} from '../../lib/evidence.ts';
import type {
  AnalysisBrief,
  BriefAssumption,
  BriefConstraint,
  ConstraintCategory,
  EvidenceVerificationStatus,
  ReviewStatus,
} from '../../types/clarivo.ts';
import { SpatialCard } from '../SpatialCard.tsx';
import { EvidenceBadges } from './EvidenceBadges.tsx';

interface AssumptionsConstraintsPanelProps {
  brief: AnalysisBrief;
  rawInput: string;
  cloudAssumptionsEnabled?: boolean;
  onUpdateAssumptions: (updater: (prev: BriefAssumption[]) => BriefAssumption[]) => void;
  onUpdateConstraints: (updater: (prev: BriefConstraint[]) => BriefConstraint[]) => void;
  onInspectEvidence: (
    quote: string,
    status?: EvidenceVerificationStatus,
    sourceDocument?: string
  ) => void;
}

const CONSTRAINT_CATEGORIES: ConstraintCategory[] = [
  'Technical',
  'Security',
  'Compliance',
  'Timeline',
  'Budget',
  'Operational',
  'Integration',
  'General',
];

function formatReviewStatus(status: ReviewStatus) {
  if (status === 'approved') return <span className="text-emerald-400">Approved</span>;
  if (status === 'rejected') return <span className="text-[#7B8290]">Rejected</span>;
  return <span className="text-[#FF7135]">Pending Review</span>;
}

export function AssumptionsConstraintsPanel({
  brief,
  rawInput,
  cloudAssumptionsEnabled = false,
  onUpdateAssumptions,
  onUpdateConstraints,
  onInspectEvidence,
}: AssumptionsConstraintsPanelProps) {
  const assumptions = brief.assumptions || [];
  const constraints = brief.constraints || [];

  const selectableRequirements = useMemo(() => {
    const all: Array<{ id: string; label: string }> = [];
    for (const r of brief.confirmedRequirements) {
      all.push({ id: r.id, label: resolveRequirementLabel(brief, r.id) });
    }
    for (const a of brief.ambiguousRequirements) {
      all.push({ id: a.id, label: resolveRequirementLabel(brief, a.id) });
    }
    for (const m of brief.missingRequirements) {
      all.push({ id: m.id, label: resolveRequirementLabel(brief, m.id) });
    }
    return all;
  }, [brief]);

  // Add assumption state
  const [showAddAssumption, setShowAddAssumption] = useState(false);
  const [newAsmStatement, setNewAsmStatement] = useState('');
  const [newAsmBasis, setNewAsmBasis] = useState('');
  const [newAsmRisk, setNewAsmRisk] = useState('');
  const [newAsmRelIds, setNewAsmRelIds] = useState<string[]>([]);

  // Edit assumption state
  const [editingAsmId, setEditingAsmId] = useState<string | null>(null);
  const [editAsmStatement, setEditAsmStatement] = useState('');
  const [editAsmBasis, setEditAsmBasis] = useState('');
  const [editAsmRisk, setEditAsmRisk] = useState('');
  const [editAsmRelIds, setEditAsmRelIds] = useState<string[]>([]);

  // Add constraint state
  const [showAddConstraint, setShowAddConstraint] = useState(false);
  const [newConCategory, setNewConCategory] = useState<ConstraintCategory>('Technical');
  const [newConStatement, setNewConStatement] = useState('');
  const [newConImpact, setNewConImpact] = useState('');
  const [newConQuote, setNewConQuote] = useState('');

  // Edit constraint state
  const [editingConId, setEditingConId] = useState<string | null>(null);
  const [editConCategory, setEditConCategory] = useState<string>('Technical');
  const [editConStatement, setEditConStatement] = useState('');
  const [editConImpact, setEditConImpact] = useState('');
  const [editConQuote, setEditConQuote] = useState('');

  const toggleIdInList = (list: string[], id: string): string[] =>
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

  const handleAddAssumption = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAsmStatement.trim() || !newAsmBasis.trim() || !newAsmRisk.trim()) return;
    const nextItem: BriefAssumption = {
      id: `asm-${Date.now()}`,
      statement: newAsmStatement.trim(),
      basis: newAsmBasis.trim(),
      riskIfWrong: newAsmRisk.trim(),
      relatedRequirementIds: newAsmRelIds,
      status: 'approved',
    };
    onUpdateAssumptions((prev) => [nextItem, ...prev]);
    setNewAsmStatement('');
    setNewAsmBasis('');
    setNewAsmRisk('');
    setNewAsmRelIds([]);
    setShowAddAssumption(false);
  };

  const handleSaveAssumption = (asm: BriefAssumption) => {
    if (!editAsmStatement.trim()) return;
    onUpdateAssumptions((prev) =>
      prev.map((item) =>
        item.id === asm.id
          ? {
              ...item,
              statement: editAsmStatement.trim(),
              basis: editAsmBasis.trim() || item.basis,
              riskIfWrong: editAsmRisk.trim() || item.riskIfWrong,
              relatedRequirementIds: editAsmRelIds,
            }
          : item
      )
    );
    setEditingAsmId(null);
  };

  const evaluateConstraintEvidence = (
    quote: string,
    previousSourceDocument?: string
  ): { evidenceQuote?: string; sourceDocument?: string } => {
    const trimmed = quote.trim();
    if (!trimmed) {
      return { evidenceQuote: undefined, sourceDocument: undefined };
    }
    const evaluated = evaluateEditedEvidence(trimmed, rawInput, {
      kind: 'risk',
      previousSourceDocument,
    });
    return {
      evidenceQuote: evaluated.evidenceQuote,
      sourceDocument: evaluated.sourceDocument,
    };
  };

  const handleAddConstraint = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newConStatement.trim() || !newConImpact.trim()) return;
    const evidenceFields = evaluateConstraintEvidence(newConQuote);
    const nextItem: BriefConstraint = {
      id: `con-${Date.now()}`,
      category: newConCategory,
      statement: newConStatement.trim(),
      impact: newConImpact.trim(),
      ...(evidenceFields.evidenceQuote
        ? { evidenceQuote: evidenceFields.evidenceQuote }
        : {}),
      ...(evidenceFields.sourceDocument
        ? { sourceDocument: evidenceFields.sourceDocument }
        : {}),
    };
    onUpdateConstraints((prev) => [nextItem, ...prev]);
    setNewConCategory('Technical');
    setNewConStatement('');
    setNewConImpact('');
    setNewConQuote('');
    setShowAddConstraint(false);
  };

  const handleSaveConstraint = (con: BriefConstraint) => {
    if (!editConStatement.trim() || !editConImpact.trim()) return;
    const prevQuote = (con.evidenceQuote || '').trim();
    const nextQuote = editConQuote.trim();
    const evidenceFields =
      nextQuote !== prevQuote
        ? evaluateConstraintEvidence(nextQuote, con.sourceDocument)
        : {
            evidenceQuote: prevQuote || undefined,
            sourceDocument: con.sourceDocument,
          };

    onUpdateConstraints((prev) =>
      prev.map((item) => {
        if (item.id !== con.id) return item;
        const next: BriefConstraint = {
          id: item.id,
          category: editConCategory.trim() || item.category,
          statement: editConStatement.trim(),
          impact: editConImpact.trim(),
        };
        if (evidenceFields.evidenceQuote) {
          next.evidenceQuote = evidenceFields.evidenceQuote;
        }
        if (evidenceFields.sourceDocument) {
          next.sourceDocument = evidenceFields.sourceDocument;
        }
        return next;
      })
    );
    setEditingConId(null);
  };

  return (
    <div className="space-y-8">
      {!cloudAssumptionsEnabled && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <div>
            <span className="font-medium text-amber-50">
              Saved in this browser only:
            </span>{' '}
            Assumptions and constraints persist in local browser storage right now. Cloud
            Firestore synchronization for these two sections stays gated off until updated
            cloud schema rules are enabled.
          </div>
        </div>
      )}

      {/* ASSUMPTIONS */}
      <section aria-label="Project assumptions">
        <SpatialCard tiltIntensity="none" className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
                Project Assumptions
              </h2>
              <p className="mt-0.5 text-xs text-[#9A9E96]">
                Implicit conditions the technical team is relying on unless clients confirm
                otherwise.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddAssumption((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-3 py-1.5 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] hover:brightness-105 active:scale-[0.98] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Assumption
            </button>
          </div>

          {showAddAssumption && (
            <form
              onSubmit={handleAddAssumption}
              className="mt-4 space-y-3 rounded-lg border border-[#2B2F38] bg-[#0F1114] p-4"
            >
              <input
                type="text"
                value={newAsmStatement}
                onChange={(e) => setNewAsmStatement(e.target.value)}
                placeholder="Assumption statement (e.g., Existing SSO supports SAML 2.0)"
                className="w-full rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                required
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  value={newAsmBasis}
                  onChange={(e) => setNewAsmBasis(e.target.value)}
                  placeholder="Basis / source attribution"
                  className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  required
                />
                <input
                  type="text"
                  value={newAsmRisk}
                  onChange={(e) => setNewAsmRisk(e.target.value)}
                  placeholder="Risk if assumption proves wrong"
                  className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  required
                />
              </div>
              {selectableRequirements.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[11px] font-medium text-[#9A9E96]">
                    Related requirements (optional)
                  </p>
                  <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                    {selectableRequirements.map((req) => {
                      const active = newAsmRelIds.includes(req.id);
                      return (
                        <button
                          key={req.id}
                          type="button"
                          onClick={() =>
                            setNewAsmRelIds((prev) => toggleIdInList(prev, req.id))
                          }
                          className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                            active
                              ? 'border-[#FF7135]/60 bg-[#FF7135]/15 text-[#FFB08E]'
                              : 'border-white/10 bg-[#080908] text-[#9A9E96] hover:text-[#F7F5EE]'
                          }`}
                        >
                          {req.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddAssumption(false)}
                  className="rounded-lg px-3 py-1.5 text-xs text-[#9A9E96]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#FF7135] px-3.5 py-1.5 text-xs font-semibold text-[#080908]"
                >
                  Save Assumption
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-[#22251F]">
            {assumptions.length === 0 ? (
              <p className="py-6 text-sm text-[#9A9E96]">
                No project assumptions captured yet. Add one above or run a fresh brief
                analysis.
              </p>
            ) : (
              assumptions.map((asm) => {
                const isEditing = editingAsmId === asm.id;
                const resolvedLinks = (asm.relatedRequirementIds || [])
                  .map((id) => resolveRequirementInfo(brief, id))
                  .filter((info): info is NonNullable<typeof info> => Boolean(info));

                return (
                  <div
                    key={asm.id}
                    className={`py-4 transition-opacity ${
                      asm.status === 'rejected' ? 'opacity-45' : 'opacity-100'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <input
                          type="text"
                          value={editAsmStatement}
                          onChange={(e) => setEditAsmStatement(e.target.value)}
                          placeholder="Assumption statement"
                          className="w-full rounded-lg border border-[#FF7135]/60 bg-[#0F1114] px-3 py-1.5 text-sm text-[#F7F5EE] focus:outline-none"
                        />
                        <input
                          type="text"
                          value={editAsmBasis}
                          onChange={(e) => setEditAsmBasis(e.target.value)}
                          placeholder="Source / basis"
                          className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                        />
                        <input
                          type="text"
                          value={editAsmRisk}
                          onChange={(e) => setEditAsmRisk(e.target.value)}
                          placeholder="Risk if wrong"
                          className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                        />
                        {selectableRequirements.length > 0 && (
                          <div>
                            <p className="mb-1 text-[11px] text-[#9A9E96]">
                              Related requirements
                            </p>
                            <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                              {selectableRequirements.map((req) => {
                                const active = editAsmRelIds.includes(req.id);
                                return (
                                  <button
                                    key={req.id}
                                    type="button"
                                    onClick={() =>
                                      setEditAsmRelIds((prev) =>
                                        toggleIdInList(prev, req.id)
                                      )
                                    }
                                    className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                                      active
                                        ? 'border-[#FF7135]/60 bg-[#FF7135]/15 text-[#FFB08E]'
                                        : 'border-white/10 bg-[#080908] text-[#9A9E96] hover:text-[#F7F5EE]'
                                    }`}
                                  >
                                    {req.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingAsmId(null)}
                            className="px-2.5 py-1 text-xs text-[#9A9E96]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveAssumption(asm)}
                            className="rounded-md bg-[#FF7135] px-3 py-1 text-xs font-semibold text-[#080908]"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9A9E96]">
                            <span className="font-mono text-[#FF7135] uppercase">
                              {asm.id}
                            </span>
                            <span aria-hidden="true">·</span>
                            {formatReviewStatus(asm.status)}
                          </div>
                          <h3 className="mt-1 text-sm font-semibold text-[#F7F5EE]">
                            {asm.statement}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-[#B6BCC8]">
                            <span className="font-medium text-[#F7F5EE]">Basis: </span>
                            {asm.basis}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-[#FF963D]">
                            <span className="font-medium">Risk if wrong: </span>
                            {asm.riskIfWrong}
                          </p>
                          {resolvedLinks.length > 0 && (
                            <p className="mt-1.5 text-[11px] text-[#9A9E96]">
                              Related requirements:{' '}
                              <span className="text-[#F7F5EE]">
                                {resolvedLinks.map((info) => info.label).join(' · ')}
                              </span>
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingAsmId(asm.id);
                              setEditAsmStatement(asm.statement);
                              setEditAsmBasis(asm.basis);
                              setEditAsmRisk(asm.riskIfWrong);
                              setEditAsmRelIds(asm.relatedRequirementIds || []);
                            }}
                            title="Edit assumption"
                            className="rounded-md p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-[#F7F5EE]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateAssumptions((prev) =>
                                prev.map((item) =>
                                  item.id === asm.id
                                    ? {
                                        ...item,
                                        status:
                                          item.status === 'approved'
                                            ? 'pending'
                                            : 'approved',
                                      }
                                    : item
                                )
                              )
                            }
                            title="Approve assumption"
                            className={`rounded-md p-1.5 ${
                              asm.status === 'approved'
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-emerald-400'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateAssumptions((prev) =>
                                prev.map((item) =>
                                  item.id === asm.id
                                    ? {
                                        ...item,
                                        status:
                                          item.status === 'rejected'
                                            ? 'pending'
                                            : 'rejected',
                                      }
                                    : item
                                )
                              )
                            }
                            title={
                              asm.status === 'rejected'
                                ? 'Restore assumption'
                                : 'Reject assumption'
                            }
                            className={`rounded-md p-1.5 ${
                              asm.status === 'rejected'
                                ? 'bg-[#191B16] text-[#F7F5EE]'
                                : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-[#E07A5F]'
                            }`}
                          >
                            {asm.status === 'rejected' ? (
                              <RotateCcw className="h-3.5 w-3.5" />
                            ) : (
                              <X className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateAssumptions((prev) =>
                                prev.filter((item) => item.id !== asm.id)
                              )
                            }
                            title="Delete assumption"
                            className="rounded-md p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </SpatialCard>
      </section>

      {/* CONSTRAINTS */}
      <section aria-label="Technical and project constraints">
        <SpatialCard tiltIntensity="none" className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
                Technical &amp; Project Constraints
              </h2>
              <p className="mt-0.5 text-xs text-[#9A9E96]">
                Fixed platform, compliance, budget, timeline, or vendor boundaries verified
                against client source input.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddConstraint((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#12141A] px-3 py-1.5 text-xs font-medium text-[#F7F5EE] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-[#FF7135]/50 hover:text-[#FF7135] active:scale-[0.98] whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Constraint
            </button>
          </div>

          {showAddConstraint && (
            <form
              onSubmit={handleAddConstraint}
              className="mt-4 space-y-3 rounded-lg border border-[#2B2F38] bg-[#0F1114] p-4"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <input
                  type="text"
                  value={newConStatement}
                  onChange={(e) => setNewConStatement(e.target.value)}
                  placeholder="Constraint statement (e.g., Must deploy on AWS eu-west-1)"
                  className="sm:col-span-3 rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  required
                />
                <select
                  value={newConCategory}
                  onChange={(e) =>
                    setNewConCategory(e.target.value as ConstraintCategory)
                  }
                  className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                >
                  {CONSTRAINT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="text"
                value={newConImpact}
                onChange={(e) => setNewConImpact(e.target.value)}
                placeholder="Delivery / architecture impact"
                className="w-full rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                required
              />
              <input
                type="text"
                value={newConQuote}
                onChange={(e) => setNewConQuote(e.target.value)}
                placeholder="Supporting source quote (optional)"
                className="w-full rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-xs italic text-[#A3A9B5] focus:border-[#FF7135] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddConstraint(false)}
                  className="rounded-lg px-3 py-1.5 text-xs text-[#9A9E96]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#FF7135] px-3.5 py-1.5 text-xs font-semibold text-[#080908]"
                >
                  Save Constraint
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-[#22251F]">
            {constraints.length === 0 ? (
              <p className="py-6 text-sm text-[#9A9E96]">
                No explicit constraints recorded yet.
              </p>
            ) : (
              constraints.map((con) => {
                const isEditing = editingConId === con.id;
                const quote = con.evidenceQuote?.trim() || '';
                const match = quote && rawInput ? verifyQuoteMatch(quote, rawInput) : 'none';
                const evidenceStatus: EvidenceVerificationStatus | undefined = quote
                  ? match === 'verbatim'
                    ? 'verified_verbatim'
                    : match === 'paraphrase'
                      ? 'paraphrase_matched'
                      : 'unverified_needs_review'
                  : undefined;
                const alignedReqIds = findRelatedRequirementIdsForConstraint(
                  brief,
                  con,
                  rawInput
                );

                return (
                  <div key={con.id} className="py-4">
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                          <input
                            type="text"
                            value={editConStatement}
                            onChange={(e) => setEditConStatement(e.target.value)}
                            placeholder="Constraint statement"
                            className="sm:col-span-3 rounded-lg border border-[#FF7135]/60 bg-[#0F1114] px-3 py-1.5 text-sm text-[#F7F5EE] focus:outline-none"
                          />
                          <select
                            value={editConCategory}
                            onChange={(e) => setEditConCategory(e.target.value)}
                            className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                          >
                            {CONSTRAINT_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                            {!CONSTRAINT_CATEGORIES.includes(
                              editConCategory as ConstraintCategory
                            ) && (
                              <option value={editConCategory}>{editConCategory}</option>
                            )}
                          </select>
                        </div>
                        <input
                          type="text"
                          value={editConImpact}
                          onChange={(e) => setEditConImpact(e.target.value)}
                          placeholder="Impact"
                          className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                        />
                        <input
                          type="text"
                          value={editConQuote}
                          onChange={(e) => setEditConQuote(e.target.value)}
                          placeholder="Supporting evidence quote (leave blank to clear)"
                          className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs italic text-[#A3A9B5] focus:border-[#FF7135] focus:outline-none"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingConId(null)}
                            className="px-2.5 py-1 text-xs text-[#9A9E96]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveConstraint(con)}
                            className="rounded-md bg-[#FF7135] px-3 py-1 text-xs font-semibold text-[#080908]"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          {evidenceStatus && (
                            <div className="mb-1.5">
                              <EvidenceBadges
                                reqCode={con.id.toUpperCase()}
                                evidenceStatus={evidenceStatus}
                                evidenceVerified={match !== 'none'}
                                sourceDocument={con.sourceDocument}
                              />
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9A9E96]">
                            <span className="font-medium text-[#D0FF69]">
                              {con.category}
                            </span>
                            {!evidenceStatus && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono uppercase text-[#9A9E96]">
                                  {con.id}
                                </span>
                              </>
                            )}
                          </div>
                          <h3 className="mt-1 text-sm font-semibold text-[#F7F5EE]">
                            {con.statement}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-[#B6BCC8]">
                            <span className="font-medium text-[#F7F5EE]">Impact: </span>
                            {con.impact}
                          </p>
                          {quote ? (
                            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#9A9E96]">
                              <span className="italic">
                                Evidence: &ldquo;{quote}&rdquo;
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onInspectEvidence(
                                    quote,
                                    evidenceStatus,
                                    con.sourceDocument
                                  )
                                }
                                className="text-[11px] font-medium text-[#FF7135] hover:underline"
                              >
                                {match !== 'none' ? 'Verify in source' : 'Check source'}
                              </button>
                            </div>
                          ) : (
                            <p className="mt-1.5 text-[11px] text-[#7B8290]">
                              No source quote linked.
                            </p>
                          )}
                          {alignedReqIds.length > 0 && (
                            <p className="mt-1.5 text-[11px] text-[#9A9E96]">
                              Related requirements:{' '}
                              <span className="text-[#F7F5EE]">
                                {alignedReqIds
                                  .map((id) => resolveRequirementLabel(brief, id))
                                  .join(' · ')}
                              </span>
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingConId(con.id);
                              setEditConCategory(con.category);
                              setEditConStatement(con.statement);
                              setEditConImpact(con.impact);
                              setEditConQuote(con.evidenceQuote || '');
                            }}
                            title="Edit constraint"
                            className="rounded-md p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-[#F7F5EE]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateConstraints((prev) =>
                                prev.filter((item) => item.id !== con.id)
                              )
                            }
                            title="Delete constraint"
                            className="rounded-md p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </SpatialCard>
      </section>
    </div>
  );
}
