import { lazy, Suspense, useState } from 'react';
import { Check, Pencil, Plus, RotateCcw, X } from 'lucide-react';
import { SpatialCard } from './SpatialCard.tsx';

const RiskRadar3D = lazy(() =>
  import('./RiskRadar3D.tsx').then((m) => ({ default: m.RiskRadar3D }))
);
import { evaluateEditedEvidence } from '../lib/evidence.ts';
import type {
  EvidenceVerificationStatus,
  ImpactLevel,
  ReviewStatus,
  ScopeRiskDimension,
  ScopeRiskItem,
} from '../types/clarivo.ts';
import { EvidenceBadges } from './workspace/EvidenceBadges.tsx';

interface ScopeRiskRadarProps {
  dimensions: ScopeRiskDimension[];
  risks: ScopeRiskItem[];
  rawInput?: string;
  onUpdateRisk: (riskId: string, patch: Partial<ScopeRiskItem>) => void;
  onAddRisk: (risk: ScopeRiskItem) => void;
  onInspectEvidence?: (
    quote: string,
    evidenceStatus?: EvidenceVerificationStatus,
    sourceDocument?: string
  ) => void;
}

export function ScopeRiskRadar({
  dimensions,
  risks,
  rawInput,
  onUpdateRisk,
  onAddRisk,
  onInspectEvidence,
}: ScopeRiskRadarProps) {
  const [selectedAxisIndex, setSelectedAxisIndex] = useState<number>(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDimension, setDraftDimension] = useState('');
  const [draftSeverity, setDraftSeverity] = useState<ImpactLevel>('Medium');
  const [draftLikelihood, setDraftLikelihood] = useState<ImpactLevel>('Medium');
  const [draftMitigation, setDraftMitigation] = useState('');
  const [draftEvidence, setDraftEvidence] = useState('');

  const [showAddForm, setShowAddForm] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDimension, setNewDimension] = useState(dimensions[0]?.axis || 'Scope Creep');
  const [newSeverity, setNewSeverity] = useState<ImpactLevel>('Medium');
  const [newMitigation, setNewMitigation] = useState('');

  const activeDim = dimensions[selectedAxisIndex] ?? dimensions[0];

  const avgRisk =
    dimensions.length > 0
      ? Math.round(dimensions.reduce((sum, d) => sum + d.score, 0) / dimensions.length)
      : 0;

  const startEditing = (risk: ScopeRiskItem) => {
    setEditingId(risk.id);
    setDraftTitle(risk.title);
    setDraftDimension(risk.dimension);
    setDraftSeverity(risk.severity);
    setDraftLikelihood(risk.likelihood);
    setDraftMitigation(risk.mitigation);
    setDraftEvidence(risk.evidenceQuote);
  };

  const commitEdit = (riskId: string) => {
    if (!draftTitle.trim()) return;
    const currentRisk = risks.find((r) => r.id === riskId);
    const nextQuote = draftEvidence.trim();
    const prevQuote = currentRisk ? currentRisk.evidenceQuote.trim() : '';
    const quoteChanged = currentRisk ? nextQuote !== prevQuote : true;

    const evidencePatch =
      currentRisk &&
      (quoteChanged || !currentRisk.evidenceStatus) &&
      (quoteChanged || currentRisk.evidenceStatus !== 'scope_change_derived')
        ? evaluateEditedEvidence(nextQuote, rawInput ?? '', {
            kind: 'risk',
            previousSourceDocument: currentRisk.sourceDocument,
          })
        : { evidenceQuote: nextQuote };

    onUpdateRisk(riskId, {
      title: draftTitle.trim(),
      dimension: draftDimension.trim() || 'Scope Creep',
      severity: draftSeverity,
      likelihood: draftLikelihood,
      mitigation: draftMitigation.trim(),
      evidenceQuote: evidencePatch.evidenceQuote,
      ...('evidenceVerified' in evidencePatch
        ? {
            evidenceVerified: evidencePatch.evidenceVerified,
            evidenceStatus: evidencePatch.evidenceStatus,
            sourceDocument: evidencePatch.sourceDocument,
          }
        : {}),
    });
    setEditingId(null);
  };

  const setStatus = (riskId: string, status: ReviewStatus) => {
    onUpdateRisk(riskId, { status });
  };

  const handleCreateRisk = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newMitigation.trim()) return;
    onAddRisk({
      id: `risk-custom-${Date.now()}`,
      title: newTitle.trim(),
      dimension: newDimension,
      severity: newSeverity,
      likelihood: 'Medium',
      mitigation: newMitigation.trim(),
      evidenceQuote: 'Added manually during architect review.',
      evidenceVerified: false,
      evidenceStatus: 'unverified_needs_review',
      status: 'approved',
    });
    setNewTitle('');
    setNewMitigation('');
    setShowAddForm(false);
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <SpatialCard tiltIntensity="none" className="p-6 lg:col-span-5">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-semibold text-[#F7F5EE]">
              3D Scope Risk Radar
            </h3>
            <p className="mt-1 text-xs text-[#9A9E96]">
              Orbit the model or select an axis to inspect exposure drivers.
            </p>
          </div>
          <div className="text-right shrink-0">
            <span className="font-mono text-lg font-semibold tabular-nums text-[#FF7135]">
              {avgRisk}
            </span>
            <span className="ml-1 text-xs text-[#9A9E96]">avg risk</span>
          </div>
        </div>

        <div className="mt-4">
          <Suspense
            fallback={
              <div className="surface-well flex h-[280px] w-full items-center justify-center rounded-xl text-xs text-[#7B8290]">
                Loading 3D Scope Risk Radar...
              </div>
            }
          >
            <RiskRadar3D
              dimensions={dimensions}
              selectedAxisIndex={selectedAxisIndex}
              onSelectAxis={setSelectedAxisIndex}
            />
          </Suspense>
        </div>

        {/* Interactive Axis Selector */}
        <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {dimensions.map((dim, idx) => {
            const isSelected = idx === selectedAxisIndex;
            return (
              <button
                key={dim.axis}
                type="button"
                onClick={() => setSelectedAxisIndex(idx)}
                className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-all active:scale-[0.98] ${
                  isSelected
                    ? 'border-[#FF7135]/60 bg-[#1B1E26] text-[#F7F5EE]'
                    : 'border-white/5 bg-[#0D0F14] text-[#9A9E96] hover:border-white/15 hover:text-[#F7F5EE]'
                }`}
              >
                <span className="truncate">{dim.axis}</span>
                <span
                  className={`font-mono font-semibold tabular-nums shrink-0 ${
                    dim.score >= 70
                      ? 'text-[#E07A5F]'
                      : isSelected
                        ? 'text-[#FF7135]'
                        : 'text-[#9A9E96]'
                  }`}
                >
                  {dim.score}
                </span>
              </button>
            );
          })}
        </div>

        {activeDim && (
          <div className="mt-4 border-t border-white/8 pt-4">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#F7F5EE]">{activeDim.axis}</span>
              <span className="font-mono font-semibold tabular-nums text-[#FF7135]">
                {activeDim.score} / 100
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-[#9A9E96]">
              {activeDim.summary}
            </p>
          </div>
        )}
      </SpatialCard>

      <SpatialCard
        tiltIntensity={editingId || showAddForm ? 'none' : 'subtle'}
        className="p-6 lg:col-span-7"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-semibold text-[#F7F5EE]">
              Risk Register &amp; Mitigations
            </h3>
            <p className="mt-1 text-xs text-[#9A9E96]">
              Edit, approve, or dismiss AI-flagged scope risks before client sign-off.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#171A21] px-3 py-1.5 text-xs font-medium text-[#F7F5EE] transition-all hover:border-[#FF7135]/50 hover:text-[#FF7135] active:scale-[0.98] whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Risk
          </button>
        </div>

        {showAddForm && (
          <form
            onSubmit={handleCreateRisk}
            className="mt-4 space-y-3 rounded-lg border border-[#2B2F38] bg-[#0F1114] p-4"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Risk title"
                className="sm:col-span-2 rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] placeholder:text-[#666C78] focus:border-[#FF7135] focus:outline-none"
                required
              />
              <select
                value={newSeverity}
                onChange={(e) => setNewSeverity(e.target.value as ImpactLevel)}
                className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
              >
                <option value="High">High Severity</option>
                <option value="Medium">Medium Severity</option>
                <option value="Low">Low Severity</option>
              </select>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <select
                value={newDimension}
                onChange={(e) => setNewDimension(e.target.value)}
                className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
              >
                {dimensions.map((d) => (
                  <option key={d.axis} value={d.axis}>
                    {d.axis}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newMitigation}
                onChange={(e) => setNewMitigation(e.target.value)}
                placeholder="Proposed mitigation plan"
                className="sm:col-span-2 rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] placeholder:text-[#666C78] focus:border-[#FF7135] focus:outline-none"
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-lg px-3 py-1.5 text-xs text-[#9A9E96] hover:text-[#F7F5EE]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#FF7135] px-3.5 py-1.5 text-xs font-semibold text-[#080908] hover:bg-[#E2C790]"
              >
                Save Risk
              </button>
            </div>
          </form>
        )}

        <div className="mt-5 divide-y divide-[#22251F]">
          {risks.length === 0 ? (
            <p className="py-8 text-center text-sm text-[#9A9E96]">
              No specific risk entries generated. Use Add Risk to log one manually.
            </p>
          ) : (
            risks.map((risk) => {
              const isEditing = editingId === risk.id;
              const isRejected = risk.status === 'rejected';
              return (
                <div
                  key={risk.id}
                  className={`py-4 first:pt-0 last:pb-0 transition-opacity ${
                    isRejected ? 'opacity-45' : 'opacity-100'
                  }`}
                >
                  {isEditing ? (
                    <div className="space-y-2.5">
                      <input
                        type="text"
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        placeholder="Risk title"
                        className="w-full rounded-lg border border-[#FF7135]/60 bg-[#0F1114] px-3 py-1.5 text-sm text-[#F7F5EE] focus:outline-none"
                      />
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <input
                          type="text"
                          value={draftDimension}
                          onChange={(e) => setDraftDimension(e.target.value)}
                          placeholder="Dimension"
                          className="rounded-lg border border-[#2B2F38] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                        />
                        <select
                          value={draftSeverity}
                          onChange={(e) => setDraftSeverity(e.target.value as ImpactLevel)}
                          className="rounded-lg border border-[#2B2F38] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                        >
                          <option value="High">High Severity</option>
                          <option value="Medium">Medium Severity</option>
                          <option value="Low">Low Severity</option>
                        </select>
                        <select
                          value={draftLikelihood}
                          onChange={(e) => setDraftLikelihood(e.target.value as ImpactLevel)}
                          className="rounded-lg border border-[#2B2F38] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                        >
                          <option value="High">High Likelihood</option>
                          <option value="Medium">Medium Likelihood</option>
                          <option value="Low">Low Likelihood</option>
                        </select>
                      </div>
                      <textarea
                        rows={2}
                        value={draftMitigation}
                        onChange={(e) => setDraftMitigation(e.target.value)}
                        placeholder="Mitigation plan"
                        className="w-full rounded-lg border border-[#2B2F38] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={draftEvidence}
                        onChange={(e) => setDraftEvidence(e.target.value)}
                        placeholder="Supporting evidence quote"
                        className="w-full rounded-lg border border-[#2B2F38] bg-[#0F1114] px-3 py-1.5 text-xs italic text-[#A3A9B5] focus:border-[#FF7135] focus:outline-none"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-md px-2.5 py-1 text-xs text-[#9A9E96] hover:text-[#F7F5EE]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => commitEdit(risk.id)}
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
                          <span>{risk.dimension}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              risk.severity === 'High'
                                ? 'font-medium text-[#E07A5F]'
                                : risk.severity === 'Medium'
                                  ? 'text-[#FF7135]'
                                  : 'text-[#9A9E96]'
                            }
                          >
                            {risk.severity} severity
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{risk.likelihood} likelihood</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              risk.status === 'approved'
                                ? 'text-emerald-400'
                                : risk.status === 'rejected'
                                  ? 'text-[#9A9E96]'
                                  : 'text-[#FF7135]'
                            }
                          >
                            {risk.status === 'approved'
                              ? 'Approved'
                              : risk.status === 'rejected'
                                ? 'Dismissed'
                                : 'Needs Review'}
                          </span>
                        </div>

                        <div className="mb-1.5">
                          <EvidenceBadges
                            evidenceStatus={risk.evidenceStatus}
                            evidenceVerified={risk.evidenceVerified}
                            sourceDocument={risk.sourceDocument}
                          />
                        </div>

                        <h4 className="mt-1 text-sm font-medium text-[#F7F5EE]">
                          {risk.title}
                        </h4>
                        <p className="mt-1 text-xs leading-relaxed text-[#A3A9B5]">
                          Mitigation: {risk.mitigation}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#7B8290]">
                          {risk.evidenceQuote ? (
                            <>
                              <span className="italic">&ldquo;{risk.evidenceQuote}&rdquo;</span>
                              {onInspectEvidence &&
                                risk.evidenceStatus !== 'scope_change_derived' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onInspectEvidence(
                                        risk.evidenceQuote,
                                        risk.evidenceStatus,
                                        risk.sourceDocument
                                      )
                                    }
                                    className="text-[11px] font-medium text-[#FF7135] hover:underline"
                                  >
                                    {risk.evidenceVerified === false
                                      ? 'Check source'
                                      : 'Verify in source'}
                                  </button>
                                )}
                            </>
                          ) : (
                            <span>No evidence quote provided — human review required.</span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEditing(risk)}
                          title="Edit risk"
                          className="rounded-md p-1.5 text-[#9A9E96] transition-colors hover:bg-[#191B16] hover:text-[#F7F5EE]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setStatus(
                              risk.id,
                              risk.status === 'approved' ? 'pending' : 'approved'
                            )
                          }
                          title="Approve risk"
                          className={`rounded-md p-1.5 transition-colors ${
                            risk.status === 'approved'
                              ? 'bg-emerald-500/15 text-emerald-400'
                              : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-emerald-400'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setStatus(
                              risk.id,
                              risk.status === 'rejected' ? 'pending' : 'rejected'
                            )
                          }
                          title={risk.status === 'rejected' ? 'Restore risk' : 'Dismiss risk'}
                          className={`rounded-md p-1.5 transition-colors ${
                            risk.status === 'rejected'
                              ? 'bg-[#191B16] text-[#F7F5EE]'
                              : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-[#E07A5F]'
                          }`}
                        >
                          {risk.status === 'rejected' ? (
                            <RotateCcw className="h-3.5 w-3.5" />
                          ) : (
                            <X className="h-3.5 w-3.5" />
                          )}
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
    </div>
  );
}
