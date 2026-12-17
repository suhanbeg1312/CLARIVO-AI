import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  FileSearch,
  GitPullRequestArrow,
  Search,
} from 'lucide-react';
import type {
  AnalysisBrief,
  EvidenceVerificationStatus,
  RequirementClassification,
  ReviewStatus,
} from '../../types/clarivo.ts';
import { SpatialCard } from '../SpatialCard.tsx';

interface TraceabilityPanelProps {
  brief: AnalysisBrief;
  onInspectEvidence: (
    quote: string,
    evidenceStatus?: EvidenceVerificationStatus,
    sourceDocument?: string
  ) => void;
  onNavigateTab: (
    tab:
      | 'overview'
      | 'requirements'
      | 'assumptions'
      | 'conflicts'
      | 'questions'
      | 'traceability'
      | 'change-impact'
      | 'dependencies'
      | 'test-cases'
      | 'deliverables'
  ) => void;
}

interface TraceRow {
  id: string;
  reqCode: string;
  title: string;
  description: string;
  classification: RequirementClassification;
  status: ReviewStatus;
  sourceQuote: string | null;
  evidenceStatus?: EvidenceVerificationStatus;
  sourceDocument?: string;
  linkedRisks: { id: string; title: string; severity: string }[];
  linkedDeliverables: { id: string; title: string; criteria: string; completed: boolean }[];
  linkedTestCases: { id: string; code: string; title: string; status: ReviewStatus }[];
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 4);
}

function overlapCount(a: string[], b: string[]): number {
  const setB = new Set(b);
  return a.filter((t) => setB.has(t)).length;
}

export function TraceabilityPanel({
  brief,
  onInspectEvidence,
  onNavigateTab,
}: TraceabilityPanelProps) {
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState<'all' | RequirementClassification>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ReviewStatus>('all');

  const rows: TraceRow[] = useMemo(() => {
    const items = [
      ...brief.confirmedRequirements.map((r, i) => ({
        id: r.id,
        reqCode: r.reqCode || `REQ-${String(i + 1).padStart(3, '0')}`,
        title: r.title,
        description: r.description,
        classification: (r.classification || 'Explicit') as RequirementClassification,
        status: r.status,
        sourceQuote: r.evidenceQuote,
        evidenceStatus:
          r.evidenceStatus ||
          (r.evidenceVerified === false
            ? ('unverified_needs_review' as const)
            : ('verified_verbatim' as const)),
        sourceDocument: r.sourceDocument,
      })),
      ...brief.ambiguousRequirements.map((a, i) => ({
        id: a.id,
        reqCode:
          a.reqCode ||
          `REQ-${String(brief.confirmedRequirements.length + i + 1).padStart(3, '0')}`,
        title: a.title,
        description: a.description,
        classification: (a.classification || 'Inferred') as RequirementClassification,
        status: a.status,
        sourceQuote: a.evidenceQuote,
        evidenceStatus:
          a.evidenceStatus ||
          (a.evidenceVerified
            ? ('verified_verbatim' as const)
            : ('unverified_needs_review' as const)),
        sourceDocument: a.sourceDocument,
      })),
      ...brief.missingRequirements.map((m, i) => ({
        id: m.id,
        reqCode:
          m.reqCode ||
          `REQ-${String(
            brief.confirmedRequirements.length +
              brief.ambiguousRequirements.length +
              i +
              1
          ).padStart(3, '0')}`,
        title: m.title,
        description: m.description,
        classification: 'Missing' as RequirementClassification,
        status: m.status,
        sourceQuote: m.evidenceQuote || null,
        evidenceStatus: m.evidenceQuote
          ? m.evidenceStatus || 'unverified_needs_review'
          : undefined,
        sourceDocument: m.sourceDocument,
      })),
    ];

    return items.map((item) => {
      const reqTokens = tokenize(`${item.title} ${item.description}`);

      const linkedRisks = brief.scopeRisks
        .filter((risk) => {
          if (risk.relatedRequirementIds?.includes(item.id)) return true;
          const riskTokens = tokenize(`${risk.title} ${risk.dimension}`);
          return overlapCount(reqTokens, riskTokens) >= 2;
        })
        .map((r) => ({ id: r.id, title: r.title, severity: r.severity }));

      const linkedDeliverables = brief.functionalDeliverables
        .filter((del) => {
          if (del.relatedRequirementIds?.includes(item.id)) return true;
          const delTokens = tokenize(`${del.title} ${del.description}`);
          return overlapCount(reqTokens, delTokens) >= 2;
        })
        .map((d) => ({
          id: d.id,
          title: d.title,
          criteria: d.acceptanceCriteria,
          completed: d.completed,
        }));

      const linkedTestCases = (brief.testCases || [])
        .filter(
          (tc) =>
            tc.relatedReqId === item.id ||
            (tc.relatedReqCode && tc.relatedReqCode === item.reqCode)
        )
        .map((tc) => ({
          id: tc.id,
          code: tc.testCaseCode,
          title: tc.title,
          status: tc.status,
        }));

      return {
        ...item,
        linkedRisks,
        linkedDeliverables,
        linkedTestCases,
      };
    });
  }, [brief]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      const matchesClass = classFilter === 'all' || row.classification === classFilter;
      const matchesStatus = statusFilter === 'all' || row.status === statusFilter;
      const matchesSearch =
        !q ||
        row.reqCode.toLowerCase().includes(q) ||
        row.title.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        (row.sourceQuote?.toLowerCase().includes(q) ?? false);
      return matchesClass && matchesStatus && matchesSearch;
    });
  }, [rows, search, classFilter, statusFilter]);

  return (
    <section aria-label="Requirement traceability matrix" className="space-y-5">
      <SpatialCard tiltIntensity="none" className="p-6">
        <div className="flex flex-col gap-4 border-b border-white/[0.06] pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
              Requirement Traceability Matrix
            </h2>
            <p className="mt-0.5 text-xs text-[#9A9E96]">
              End-to-end audit trail from client quote through scope risks and
              deliverable acceptance criteria.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7B8290]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search REQ-ID, title, or quote..."
                className="surface-well w-56 rounded-lg py-1.5 pl-8 pr-3 text-xs text-[#F7F5EE] placeholder:text-[#9A9E96] focus:border-[#FF7135] focus:outline-none"
              />
            </div>

            <select
              value={classFilter}
              onChange={(e) =>
                setClassFilter(e.target.value as 'all' | RequirementClassification)
              }
              aria-label="Filter by classification"
              className="surface-well rounded-lg px-2.5 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
            >
              <option value="all">All Types</option>
              <option value="Explicit">Explicit</option>
              <option value="Inferred">Inferred</option>
              <option value="Missing">Missing</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | ReviewStatus)}
              aria-label="Filter by approval status"
              className="surface-well rounded-lg px-2.5 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
        </div>

        {/* Desktop Table */}
        <div className="mt-4 hidden overflow-x-auto lg:block">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[11px] font-medium text-[#9A9E96]">
                <th className="py-3 pr-4">ID &amp; Status</th>
                <th className="py-3 pr-4">Requirement</th>
                <th className="py-3 pr-4">Source Evidence</th>
                <th className="py-3 pr-4">Associated Risks</th>
                <th className="py-3 pr-4">Deliverable &amp; AC</th>
                <th className="py-3">QA Test Cases</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#9A9E96]">
                    No requirements match the current filter.
                  </td>
                </tr>
              ) : (
                filtered.map((row) => (
                  <tr key={row.id} className="align-top hover:bg-white/[0.015]">
                    <td className="py-3.5 pr-4 whitespace-nowrap">
                      <span className="font-mono font-semibold text-[#FF7135]">
                        {row.reqCode}
                      </span>
                      <div className="mt-1 flex flex-col gap-1 text-[10px]">
                        <span className="text-[#9EC1E6]">{row.classification}</span>
                        <span
                          className={
                            row.status === 'approved'
                              ? 'text-emerald-400'
                              : row.status === 'rejected'
                                ? 'text-[#7B8290]'
                                : 'text-amber-300'
                          }
                        >
                          {row.status}
                        </span>
                      </div>
                    </td>

                    <td className="max-w-xs py-3.5 pr-4">
                      <button
                        type="button"
                        onClick={() => onNavigateTab('requirements')}
                        className="text-left font-medium text-[#F7F5EE] hover:text-[#FF7135]"
                      >
                        {row.title}
                      </button>
                      <p className="mt-1 line-clamp-2 text-[11px] text-[#9A9E96]">
                        {row.description}
                      </p>
                    </td>

                    <td className="max-w-xs py-3.5 pr-4">
                      {row.sourceQuote ? (
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            {row.evidenceStatus === 'verified_verbatim' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" /> Verified Verbatim
                              </span>
                            ) : row.evidenceStatus === 'paraphrase_matched' ? (
                              <span className="inline-flex items-center gap-1 text-[#FFB067]">
                                <FileSearch className="h-3 w-3" /> Paraphrase Matched
                              </span>
                            ) : row.evidenceStatus === 'scope_change_derived' ? (
                              <span className="inline-flex items-center gap-1 text-[#D0FF69]">
                                <GitPullRequestArrow className="h-3 w-3" /> Scope Change Derived
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-300">
                                <AlertTriangle className="h-3 w-3" /> Unverified · Human Review
                              </span>
                            )}
                            {row.sourceDocument && (
                              <span className="text-[#9A9E96]">({row.sourceDocument})</span>
                            )}
                          </div>
                          <p className="mt-1 line-clamp-2 italic text-[11px] text-[#B6BCC8]">
                            &ldquo;{row.sourceQuote}&rdquo;
                          </p>
                          {row.evidenceStatus !== 'scope_change_derived' && (
                            <button
                              type="button"
                              onClick={() =>
                                onInspectEvidence(
                                  row.sourceQuote!,
                                  row.evidenceStatus,
                                  row.sourceDocument
                                )
                              }
                              className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-[#FF7135] hover:underline"
                            >
                              {row.evidenceStatus === 'unverified_needs_review'
                                ? 'Check Source'
                                : 'Inspect Source'}{' '}
                              <ExternalLink className="h-2.5 w-2.5" />
                            </button>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#7B8290]">
                          Omitted from client input
                        </span>
                      )}
                    </td>

                    <td className="max-w-[200px] py-3.5 pr-4">
                      {row.linkedRisks.length > 0 ? (
                        <div className="space-y-1">
                          {row.linkedRisks.slice(0, 2).map((risk) => (
                            <button
                              key={risk.id}
                              type="button"
                              onClick={() => onNavigateTab('overview')}
                              className="block w-full rounded border border-white/10 bg-[#111520] px-2 py-1 text-left text-[11px] text-[#F7F5EE] hover:border-[#FF7135]/40"
                            >
                              <span className="text-[#E07A5F]">{risk.severity}: </span>
                              {risk.title}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11px] text-[#7B8290]">None linked</span>
                      )}
                    </td>

                    <td className="max-w-xs py-3.5 pr-4">
                      {row.linkedDeliverables.length > 0 ? (
                        <div className="space-y-1.5">
                          {row.linkedDeliverables.slice(0, 2).map((del) => (
                            <button
                              key={del.id}
                              type="button"
                              onClick={() => onNavigateTab('deliverables')}
                              className="block w-full rounded border border-white/10 bg-[#050605] px-2.5 py-1.5 text-left hover:border-[#FF7135]/40"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#F1EEE7]">
                                <span className="truncate">{del.title}</span>
                                <ArrowRight className="h-3 w-3 shrink-0 text-[#FF7135]" />
                              </div>
                              <p className="mt-0.5 line-clamp-1 text-[10px] text-[#9A9E96]">
                                AC: {del.criteria}
                              </p>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onNavigateTab('deliverables')}
                          className="text-[11px] text-[#7B8290] hover:text-[#FF7135]"
                        >
                          Map in Deliverables →
                        </button>
                      )}
                    </td>

                    <td className="max-w-[180px] py-3.5">
                      {row.linkedTestCases.length > 0 ? (
                        <div className="space-y-1">
                          {row.linkedTestCases.slice(0, 2).map((tc) => (
                            <button
                              key={tc.id}
                              type="button"
                              onClick={() => onNavigateTab('test-cases')}
                              className="block w-full rounded border border-white/10 bg-[#050605] px-2 py-1 text-left text-[10px] hover:border-[#FF7135]/40"
                            >
                              <span className="font-mono font-semibold text-[#FF7135]">
                                {tc.code}
                              </span>{' '}
                              <span className="text-[#C9C5BC] line-clamp-1">{tc.title}</span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onNavigateTab('test-cases')}
                          className="text-[11px] text-[#7B8290] hover:text-[#FF7135]"
                        >
                          Generate tests →
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile / Tablet Stacked Cards */}
        <div className="mt-4 space-y-3 lg:hidden">
          {filtered.map((row) => (
            <div
              key={row.id}
              className="rounded-xl border border-white/[0.07] bg-[#050605] p-4 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-[#FF7135]">
                  {row.reqCode} · {row.classification}
                </span>
                <span className="capitalize text-[#9A9E96]">{row.status}</span>
              </div>
              <p className="mt-1 font-medium text-[#F7F5EE]">{row.title}</p>
              {row.sourceQuote && (
                <button
                  type="button"
                  onClick={() =>
                    onInspectEvidence(
                      row.sourceQuote!,
                      row.evidenceStatus,
                      row.sourceDocument
                    )
                  }
                  className="mt-1.5 block text-left italic text-[11px] text-[#9A9E96] underline"
                >
                  &ldquo;{row.sourceQuote}&rdquo;
                </button>
              )}
              <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-[#9A9E96]">
                <span>Risks: {row.linkedRisks.length}</span>
                <span>·</span>
                <span>Deliverables: {row.linkedDeliverables.length}</span>
                <span>·</span>
                <span>Tests: {row.linkedTestCases.length}</span>
              </div>
            </div>
          ))}
        </div>
      </SpatialCard>
    </section>
  );
}
