import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  FlaskConical,
  Loader2,
  Pencil,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  resolveRequirementInfo,
  resolveRequirementLabel,
} from '../../lib/evidence.ts';
import { getFirebaseAuthHeaders } from '../../lib/firebase.ts';
import type {
  AnalysisBrief,
  GeneratedTestCase,
  PriorityLevel,
  ReviewStatus,
} from '../../types/clarivo.ts';
import { SpatialCard } from '../SpatialCard.tsx';

interface TestCasesPanelProps {
  brief: AnalysisBrief;
  onReplaceTestCases: (nextCases: GeneratedTestCase[]) => void;
  onUpdateTestCase: (id: string, patch: Partial<GeneratedTestCase>) => void;
  onRemoveTestCase: (id: string) => void;
}

export function TestCasesPanel({
  brief,
  onReplaceTestCases,
  onUpdateTestCase,
  onRemoveTestCase,
}: TestCasesPanelProps) {
  const testCases = brief.testCases || [];
  const [selectedReqId, setSelectedReqId] = useState<string>('approved');
  const [statusFilter, setStatusFilter] = useState<'all' | ReviewStatus>('all');
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editPreconditions, setEditPreconditions] = useState('');
  const [editCriteria, setEditCriteria] = useState('');
  const [editSteps, setEditSteps] = useState('');
  const [editExpected, setEditExpected] = useState('');
  const [editPriority, setEditPriority] = useState<PriorityLevel>('Must-Have');

  const reqCatalog = useMemo(() => {
    return [
      ...brief.confirmedRequirements.map((r, i) => ({
        id: r.id,
        code: r.reqCode || `REQ-${String(i + 1).padStart(3, '0')}`,
        title: r.title,
        status: r.status,
      })),
      ...brief.ambiguousRequirements.map((a, i) => ({
        id: a.id,
        code:
          a.reqCode ||
          `REQ-${String(brief.confirmedRequirements.length + i + 1).padStart(3, '0')}`,
        title: a.title,
        status: a.status,
      })),
    ];
  }, [brief.confirmedRequirements, brief.ambiguousRequirements]);

  const filtered = useMemo(() => {
    return testCases.filter((tc) => {
      if (statusFilter !== 'all' && tc.status !== statusFilter) return false;
      if (
        selectedReqId !== 'approved' &&
        selectedReqId !== 'all' &&
        tc.relatedReqId !== selectedReqId
      ) {
        return false;
      }
      return true;
    });
  }, [testCases, statusFilter, selectedReqId]);

  const handleGenerate = async () => {
    setIsGenerating(true);
    setError(null);
    try {
      const requirementIds =
        selectedReqId !== 'approved' && selectedReqId !== 'all'
          ? [selectedReqId]
          : undefined;
      const authHeaders = await getFirebaseAuthHeaders();
      const response = await fetch('/api/test-cases/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ brief, requirementIds }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        setError(body?.error || `Test case generation failed (${response.status}).`);
        return;
      }
      const generated: GeneratedTestCase[] = Array.isArray(body?.testCases)
        ? body.testCases
        : [];
      if (requirementIds && requirementIds.length === 1) {
        // Merge generated cases for this specific requirement, preserving existing approved ones for other reqs
        const kept = testCases.filter(
          (tc) => tc.relatedReqId !== requirementIds[0] || tc.status === 'approved'
        );
        const merged = [...kept, ...generated].map((tc, idx) => ({
          ...tc,
          testCaseCode: `TEST-${String(idx + 1).padStart(3, '0')}`,
        }));
        onReplaceTestCases(merged);
      } else {
        const preservedApproved = testCases.filter((tc) => tc.status === 'approved');
        const seenTitles = new Set(
          preservedApproved.map((tc) => `${tc.relatedReqId}:${tc.title.toLowerCase()}`)
        );
        const fresh = generated.filter(
          (tc) => !seenTitles.has(`${tc.relatedReqId}:${tc.title.toLowerCase()}`)
        );
        const combined = [...preservedApproved, ...fresh].map((tc, idx) => ({
          ...tc,
          testCaseCode: `TEST-${String(idx + 1).padStart(3, '0')}`,
        }));
        onReplaceTestCases(combined);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to reach test case generator.'
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const approvedCount = testCases.filter((t) => t.status === 'approved').length;

  return (
    <section aria-label="Acceptance criteria and AI test cases" className="space-y-6">
      <SpatialCard tiltIntensity="none" className="p-6">
        <div className="flex flex-col gap-4 border-b border-white/[0.06] pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
                Acceptance Criteria &amp; QA Test Cases
              </h2>
              <span className="rounded border border-amber-400/35 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-200">
                AI-Generated Draft · Not Executed
              </span>
            </div>
            <p className="mt-1 text-xs text-[#9A9E96]">
              Structured verification scenarios linked directly to REQ-IDs. Drafts
              require QA &amp; engineering execution before marking passed.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={selectedReqId}
              onChange={(e) => setSelectedReqId(e.target.value)}
              aria-label="Target requirement scope"
              className="surface-well max-w-[230px] rounded-lg px-2.5 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
            >
              <option value="approved">Approved / Core Requirements</option>
              <option value="all">All Test Cases View</option>
              {reqCatalog.map((req) => (
                <option key={req.id} value={req.id}>
                  {req.code} · {req.title}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={isGenerating}
              onClick={handleGenerate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-3.5 py-2 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] transition-all hover:brightness-105 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Generating Cases...
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  Generate Draft Test Cases
                </>
              )}
            </button>
          </div>
        </div>

        {/* Summary & Status Filter Bar */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs text-[#9A9E96]">
            <span>
              Total Drafts:{' '}
              <strong className="font-mono text-[#F7F5EE]">{testCases.length}</strong>
            </span>
            <span>
              QA Approved:{' '}
              <strong className="font-mono text-emerald-400">{approvedCount}</strong>
            </span>
            <span className="inline-flex items-center gap-1 text-[#9A9E96]">
              <AlertCircle className="h-3.5 w-3.5 text-amber-300" />
              Execution status: Not executed (design review only)
            </span>
          </div>

          <div className="surface-well flex items-center gap-1 rounded-xl p-1">
            {(['all', 'pending', 'approved', 'rejected'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`rounded-lg px-2.5 py-1 text-xs capitalize transition-colors ${
                  statusFilter === status
                    ? 'border border-white/10 bg-[#1B1F27] text-[#F7F5EE] font-medium'
                    : 'text-[#9A9E96] hover:text-[#F7F5EE]'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2 text-xs text-red-200">
            {error}
          </div>
        )}

        <div className="mt-5 divide-y divide-white/[0.06]">
          {filtered.length === 0 ? (
            <div className="py-12 text-center">
              <FlaskConical className="mx-auto h-7 w-7 text-[#6E91B8]" />
              <p className="mt-2.5 text-sm font-medium text-[#F7F5EE]">
                No QA test cases generated for this filter yet.
              </p>
              <p className="mt-1 text-xs text-[#9A9E96]">
                Select approved requirements or a specific REQ-ID above and click
                &ldquo;Generate Draft Test Cases&rdquo;.
              </p>
            </div>
          ) : (
            filtered.map((tc) => {
              const isEditing = editingId === tc.id;
              const reqInfo = resolveRequirementInfo(brief, tc.relatedReqId);
              const reqMatch = reqCatalog.find((r) => r.id === tc.relatedReqId);
              return (
                <div
                  key={tc.id}
                  className={`py-5 transition-opacity ${
                    tc.status === 'rejected' ? 'opacity-45' : 'opacity-100'
                  }`}
                >
                  {isEditing ? (
                    <div className="space-y-3 rounded-xl border border-[#FF7135]/35 bg-[#050605] p-4">
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          placeholder="Test case title"
                          className="sm:col-span-3 rounded-lg border border-[#FF7135]/50 bg-[#11130F] px-3 py-1.5 text-sm text-[#F7F5EE] focus:outline-none"
                        />
                        <select
                          value={editPriority}
                          onChange={(e) =>
                            setEditPriority(e.target.value as PriorityLevel)
                          }
                          className="rounded-lg border border-white/10 bg-[#11130F] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                        >
                          <option value="Must-Have">Must-Have</option>
                          <option value="Should-Have">Should-Have</option>
                          <option value="Nice-to-Have">Nice-to-Have</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#9A9E96]">
                          Preconditions
                        </label>
                        <input
                          type="text"
                          value={editPreconditions}
                          onChange={(e) => setEditPreconditions(e.target.value)}
                          className="surface-well mt-1 w-full rounded-lg px-3 py-1.5 text-xs text-[#F7F5EE]"
                        />
                      </div>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div>
                          <label className="block text-[11px] text-[#9A9E96]">
                            Acceptance Criteria (one per line)
                          </label>
                          <textarea
                            rows={3}
                            value={editCriteria}
                            onChange={(e) => setEditCriteria(e.target.value)}
                            className="surface-well mt-1 w-full rounded-lg p-2.5 text-xs text-[#F7F5EE]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#9A9E96]">
                            Test Steps (one per line)
                          </label>
                          <textarea
                            rows={3}
                            value={editSteps}
                            onChange={(e) => setEditSteps(e.target.value)}
                            className="surface-well mt-1 w-full rounded-lg p-2.5 text-xs text-[#F7F5EE]"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#9A9E96]">
                          Expected Result
                        </label>
                        <input
                          type="text"
                          value={editExpected}
                          onChange={(e) => setEditExpected(e.target.value)}
                          className="surface-well mt-1 w-full rounded-lg px-3 py-1.5 text-xs text-[#F7F5EE]"
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1 text-xs text-[#9A9E96]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextCriteria = editCriteria
                              .split('\n')
                              .map((s) => s.trim())
                              .filter(Boolean);
                            const nextSteps = editSteps
                              .split('\n')
                              .map((s) => s.trim())
                              .filter(Boolean);
                            onUpdateTestCase(tc.id, {
                              title: editTitle.trim() || tc.title,
                              preconditions: editPreconditions.trim() || tc.preconditions,
                              acceptanceCriteria:
                                nextCriteria.length > 0
                                  ? nextCriteria
                                  : tc.acceptanceCriteria,
                              steps: nextSteps.length > 0 ? nextSteps : tc.steps,
                              expectedResult: editExpected.trim() || tc.expectedResult,
                              priority: editPriority,
                            });
                            setEditingId(null);
                          }}
                          className="rounded-md bg-[#FF7135] px-3 py-1 text-xs font-semibold text-[#080908]"
                        >
                          Save Test Case
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="font-mono font-semibold text-[#FF7135]">
                            {tc.testCaseCode}
                          </span>
                          <span className="rounded border border-white/10 bg-[#11130F] px-1.5 py-0.5 font-mono text-[10px] text-[#9EC1E6]">
                            Linked:{' '}
                            {tc.relatedReqCode ||
                              reqInfo?.reqCode ||
                              reqMatch?.code ||
                              resolveRequirementLabel(brief, tc.relatedReqId, {
                                includeTitle: false,
                              })}
                          </span>
                          <span className="text-[#9A9E96]">· {tc.priority}</span>
                          <span className="rounded border border-amber-400/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                            AI Draft · Not Executed
                          </span>
                          <span
                            className={
                              tc.status === 'approved'
                                ? 'text-emerald-400'
                                : tc.status === 'rejected'
                                  ? 'text-[#7B8290]'
                                  : 'text-[#FF7135]'
                            }
                          >
                            {tc.status}
                          </span>
                        </div>

                        <h3 className="text-sm font-medium text-[#F7F5EE]">
                          {tc.title}
                        </h3>

                        {(reqInfo || reqMatch) && (
                          <p className="text-[11px] text-[#9A9E96]">
                            Requirement: {reqInfo?.title || reqMatch?.title}
                          </p>
                        )}

                        <p className="text-xs text-[#B6BCC8]">
                          <span className="font-medium text-[#F7F5EE]">Preconditions: </span>
                          {tc.preconditions}
                        </p>

                        <div className="grid grid-cols-1 gap-3 pt-1 md:grid-cols-2">
                          {tc.acceptanceCriteria.length > 0 && (
                            <div className="rounded-lg border border-white/[0.06] bg-[#050605] p-3">
                              <p className="font-mono text-[10px] uppercase tracking-wide text-[#FF7135]">
                                Acceptance Criteria
                              </p>
                              <ul className="mt-1.5 space-y-1 text-xs text-[#C9C5BC]">
                                {tc.acceptanceCriteria.map((ac, idx) => (
                                  <li key={idx}>• {ac}</li>
                                ))}
                              </ul>
                            </div>
                          )}

                          <div className="rounded-lg border border-white/[0.06] bg-[#050605] p-3">
                            <p className="font-mono text-[10px] uppercase tracking-wide text-[#9EC1E6]">
                              Execution Steps
                            </p>
                            <ol className="mt-1.5 space-y-1 text-xs text-[#C9C5BC]">
                              {tc.steps.map((step, idx) => (
                                <li key={idx}>
                                  <span className="font-mono text-[#7B8290]">
                                    {idx + 1}.
                                  </span>{' '}
                                  {step}
                                </li>
                              ))}
                            </ol>
                          </div>
                        </div>

                        <p className="text-xs text-emerald-300/90">
                          <span className="font-medium text-emerald-200">
                            Expected Result:{' '}
                          </span>
                          {tc.expectedResult}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onUpdateTestCase(tc.id, { status: 'approved' })}
                          title="Approve test case draft"
                          className={`rounded-md p-1.5 transition-colors ${
                            tc.status === 'approved'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-emerald-400'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateTestCase(tc.id, { status: 'rejected' })}
                          title="Reject test case draft"
                          className={`rounded-md p-1.5 transition-colors ${
                            tc.status === 'rejected'
                              ? 'bg-red-500/15 text-red-300'
                              : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-red-400'
                          }`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(tc.id);
                            setEditTitle(tc.title);
                            setEditPreconditions(tc.preconditions);
                            setEditCriteria(tc.acceptanceCriteria.join('\n'));
                            setEditSteps(tc.steps.join('\n'));
                            setEditExpected(tc.expectedResult);
                            setEditPriority(tc.priority);
                          }}
                          title="Edit test case"
                          className="rounded-md p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-[#F7F5EE]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveTestCase(tc.id)}
                          title="Delete test case"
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
  );
}
