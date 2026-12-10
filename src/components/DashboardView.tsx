import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  FilePlus2,
  Lightbulb,
  Search,
  Trash2,
} from 'lucide-react';
import { computeLiveReadiness } from '../lib/readiness.ts';
import type { ClarivoProject } from '../types/clarivo.ts';
import type { WorkspaceTab } from './BriefWorkspace.tsx';
import { SpatialCard } from './SpatialCard.tsx';

interface DashboardViewProps {
  projects: ClarivoProject[];
  onOpenProject: (projectId: string, initialTab?: WorkspaceTab) => void;
  onDeleteProject: (projectId: string) => void;
  onStartNewAnalysis: () => void;
  isLoadingCloud?: boolean;
}

interface AttentionItem {
  id: string;
  projectId: string;
  projectTitle: string;
  tab: WorkspaceTab;
  severity: 'critical' | 'high' | 'medium';
  label: string;
  detail: string;
}

export function DashboardView({
  projects,
  onOpenProject,
  onDeleteProject,
  onStartNewAnalysis,
  isLoadingCloud = false,
}: DashboardViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [readinessFilter, setReadinessFilter] = useState<'all' | 'ready' | 'review'>(
    'all'
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const stats = useMemo(() => {
    const total = projects.length;
    const avgReadiness =
      total > 0
        ? Math.round(
            projects.reduce(
              (acc, p) => acc + computeLiveReadiness(p.brief).adjustedScore,
              0
            ) / total
          )
        : 0;
    const openQuestions = projects.reduce(
      (acc, p) =>
        acc +
        p.brief.prioritisedQuestions.filter(
          (q) =>
            q.status !== 'rejected' &&
            (!q.answerNotes || q.answerNotes.trim().length === 0)
        ).length,
      0
    );
    const unresolvedConflicts = projects.reduce(
      (acc, p) =>
        acc +
        (p.brief.conflicts || []).filter(
          (c) =>
            c.resolutionStatus === 'unresolved' ||
            c.resolutionStatus === 'genuine_conflict' ||
            c.resolutionStatus === 'clarification_requested'
        ).length,
      0
    );
    const pendingChanges = projects.reduce(
      (acc, p) =>
        acc +
        (p.brief.changeProposals || []).filter(
          (cp) => cp.status === 'pending' || cp.status === 'clarification_requested'
        ).length,
      0
    );
    const completedDeliverables = projects.reduce(
      (acc, p) =>
        acc + p.brief.functionalDeliverables.filter((d) => d.completed).length,
      0
    );
    const totalDeliverables = projects.reduce(
      (acc, p) => acc + p.brief.functionalDeliverables.length,
      0
    );

    return {
      total,
      avgReadiness,
      openQuestions,
      unresolvedConflicts,
      pendingChanges,
      completedDeliverables,
      totalDeliverables,
    };
  }, [projects]);

  const attentionItems: AttentionItem[] = useMemo(() => {
    const items: AttentionItem[] = [];
    for (const p of projects) {
      const { brief } = p;
      const criticalConflicts = (brief.conflicts || []).filter(
        (c) =>
          (c.severity === 'Critical' || c.severity === 'High') &&
          (c.resolutionStatus === 'unresolved' || c.resolutionStatus === 'genuine_conflict')
      );
      if (criticalConflicts.length > 0) {
        items.push({
          id: `att-conf-${p.id}`,
          projectId: p.id,
          projectTitle: brief.projectTitle,
          tab: 'conflicts',
          severity: 'critical',
          label: `${criticalConflicts.length} critical/high conflict${criticalConflicts.length > 1 ? 's' : ''}`,
          detail: criticalConflicts[0].title,
        });
      }

      const openP0 = brief.prioritisedQuestions.filter(
        (q) => q.priority === 'P0' && q.status !== 'rejected' && !q.answerNotes?.trim()
      );
      if (openP0.length > 0) {
        items.push({
          id: `att-p0-${p.id}`,
          projectId: p.id,
          projectTitle: brief.projectTitle,
          tab: 'questions',
          severity: 'high',
          label: `${openP0.length} blocking P0 clarification${openP0.length > 1 ? 's' : ''}`,
          detail: openP0[0].question,
        });
      }

      const unverifiedEvidence = [
        ...brief.confirmedRequirements,
        ...brief.ambiguousRequirements,
      ].filter((r) => r.evidenceStatus === 'unverified_needs_review').length;
      if (unverifiedEvidence > 0) {
        items.push({
          id: `att-ev-${p.id}`,
          projectId: p.id,
          projectTitle: brief.projectTitle,
          tab: 'requirements',
          severity: 'medium',
          label: `${unverifiedEvidence} unverified evidence quote${unverifiedEvidence > 1 ? 's' : ''}`,
          detail: 'Needs human verification against original client text.',
        });
      }

      const openChanges = (brief.changeProposals || []).filter(
        (c) => c.status === 'pending' || c.status === 'clarification_requested'
      );
      if (openChanges.length > 0) {
        items.push({
          id: `att-chg-${p.id}`,
          projectId: p.id,
          projectTitle: brief.projectTitle,
          tab: 'change-impact',
          severity: 'high',
          label: `${openChanges.length} pending scope change${openChanges.length > 1 ? 's' : ''}`,
          detail: openChanges[0].proposedChange,
        });
      }
    }
    return items.slice(0, 6);
  }, [projects]);

  const smartRecommendations = useMemo(() => {
    const recs: { projectId: string; title: string; reason: string; tab: WorkspaceTab }[] = [];
    for (const p of projects) {
      const highMissing = p.brief.missingRequirements.filter(
        (m) => m.impact === 'High' && m.status === 'pending'
      );
      if (highMissing.length > 0) {
        recs.push({
          projectId: p.id,
          title: `Confirm "${highMissing[0].title}" in ${p.brief.projectTitle}`,
          reason: `${highMissing.length} high-impact omitted specification${highMissing.length > 1 ? 's' : ''} remain unconfirmed.`,
          tab: 'requirements',
        });
      }
      const openHighRisks = p.brief.scopeRisks.filter(
        (r) => r.severity === 'High' && r.status === 'pending'
      );
      if (openHighRisks.length > 0) {
        recs.push({
          projectId: p.id,
          title: `Review ${openHighRisks.length} high-severity scope risk${openHighRisks.length > 1 ? 's' : ''} in ${p.brief.projectTitle}`,
          reason: openHighRisks[0].mitigation,
          tab: 'overview',
        });
      }
    }
    return recs.slice(0, 4);
  }, [projects]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      const liveScore = computeLiveReadiness(p.brief).adjustedScore;
      const matchesSearch =
        !q ||
        p.brief.projectTitle.toLowerCase().includes(q) ||
        p.brief.clientName.toLowerCase().includes(q) ||
        p.brief.executiveSummary.toLowerCase().includes(q);
      const matchesFilter =
        readinessFilter === 'all'
          ? true
          : readinessFilter === 'ready'
            ? liveScore >= 65
            : liveScore < 65;
      return matchesSearch && matchesFilter;
    });
  }, [projects, searchQuery, readinessFilter]);

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-[#22251F] pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium tracking-wide text-[#FF7135]">
            Requirement Intelligence Workspace
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-[#F7F5EE] sm:text-3xl">
            Turn ambiguity into clarity.
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-[#9A9E96]">
            Convert unstructured client correspondence and RFPs into evidence-backed briefs
            with automated conflict detection, test drafts, and live readiness telemetry.
          </p>
        </div>

        <button
          type="button"
          onClick={onStartNewAnalysis}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-4 py-2.5 text-sm font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_10px_24px_-8px_rgba(214,184,124,0.45)] transition-all hover:brightness-105 active:scale-[0.985] whitespace-nowrap shrink-0"
        >
          <FilePlus2 className="h-4 w-4" />
          New Requirement Analysis
        </button>
      </div>

      {/* Project Health Overview Strip */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
        <SpatialCard tiltIntensity="standard" className="p-4">
          <p className="text-[11px] text-[#9A9E96]">Active Briefs</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#F7F5EE]">
            {stats.total}
          </p>
          <p className="mt-1 text-[11px] text-[#737A87]">Saved in workspace</p>
        </SpatialCard>

        <SpatialCard tiltIntensity="standard" className="p-4">
          <p className="text-[11px] text-[#9A9E96]">Avg. Readiness</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#FF7135]">
            {stats.total > 0 ? `${stats.avgReadiness}/100` : '—'}
          </p>
          <p className="mt-1 text-[11px] text-[#737A87]">Live deterministic score</p>
        </SpatialCard>

        <SpatialCard tiltIntensity="standard" className="p-4">
          <p className="text-[11px] text-[#9A9E96]">Unresolved Conflicts</p>
          <p
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              stats.unresolvedConflicts > 0 ? 'text-[#E07A5F]' : 'text-emerald-400'
            }`}
          >
            {stats.unresolvedConflicts}
          </p>
          <p className="mt-1 text-[11px] text-[#737A87]">Competing constraints</p>
        </SpatialCard>

        <SpatialCard tiltIntensity="standard" className="p-4">
          <p className="text-[11px] text-[#9A9E96]">Pending Clarifications</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#F7F5EE]">
            {stats.openQuestions}
          </p>
          <p className="mt-1 text-[11px] text-[#737A87]">Awaiting client input</p>
        </SpatialCard>

        <SpatialCard tiltIntensity="standard" className="p-4">
          <p className="text-[11px] text-[#9A9E96]">Pending Scope Changes</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#9EC1E6]">
            {stats.pendingChanges}
          </p>
          <p className="mt-1 text-[11px] text-[#737A87]">Impact reviews open</p>
        </SpatialCard>

        <SpatialCard tiltIntensity="standard" className="p-4">
          <p className="text-[11px] text-[#9A9E96]">Deliverables</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-[#F7F5EE]">
            {stats.totalDeliverables > 0
              ? `${stats.completedDeliverables}/${stats.totalDeliverables}`
              : '—'}
          </p>
          <p className="mt-1 text-[11px] text-[#737A87]">Checklist milestones</p>
        </SpatialCard>
      </div>

      {/* Action Centre & Smart Recommendations */}
      {projects.length > 0 && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <SpatialCard tiltIntensity="none" className="p-5 lg:col-span-7">
            <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[#FF7135]" />
                <h2 className="font-display text-sm font-semibold text-[#F7F5EE]">
                  What Needs Your Attention
                </h2>
              </div>
              <span className="font-mono text-[11px] text-[#9A9E96]">
                {attentionItems.length} action{attentionItems.length === 1 ? '' : 's'}
              </span>
            </div>

            {attentionItems.length === 0 ? (
              <div className="flex items-center gap-2.5 py-6 text-xs text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  All active briefs have zero unresolved critical conflicts or blocking P0
                  questions.
                </span>
              </div>
            ) : (
              <div className="mt-3 divide-y divide-white/[0.05]">
                {attentionItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenProject(item.projectId, item.tab)}
                    className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:bg-white/[0.02] px-1 rounded"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                            item.severity === 'critical'
                              ? 'bg-red-500/15 text-red-300'
                              : item.severity === 'high'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-[#6E91B8]/20 text-[#9EC1E6]'
                          }`}
                        >
                          {item.label}
                        </span>
                        <span className="truncate font-medium text-[#F7F5EE]">
                          {item.projectTitle}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-[#9A9E96]">
                        {item.detail}
                      </p>
                    </div>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#FF7135]" />
                  </button>
                ))}
              </div>
            )}
          </SpatialCard>

          <SpatialCard tiltIntensity="none" className="p-5 lg:col-span-5">
            <div className="flex items-center gap-2 border-b border-white/[0.06] pb-3">
              <Lightbulb className="h-4 w-4 text-[#FF7135]" />
              <h2 className="font-display text-sm font-semibold text-[#F7F5EE]">
                Smart Recommendations
              </h2>
            </div>
            {smartRecommendations.length === 0 ? (
              <p className="py-6 text-xs text-[#9A9E96]">
                No high-impact open gaps or unreviewed scope risks detected right now.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {smartRecommendations.map((rec, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onOpenProject(rec.projectId, rec.tab)}
                    className="block w-full rounded-lg border border-white/[0.06] bg-[#050605] p-3 text-left transition-colors hover:border-[#FF7135]/45"
                  >
                    <p className="text-xs font-medium text-[#F7F5EE]">{rec.title}</p>
                    <p className="mt-1 line-clamp-2 text-[11px] text-[#9A9E96]">
                      {rec.reason}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </SpatialCard>
        </div>
      )}

      {/* Recent Projects Section */}
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
            Recent Analyzed Projects
          </h2>

          {projects.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 sm:w-64 sm:flex-initial">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#7B8290]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter by title or client..."
                  className="w-full rounded-lg border border-[#262932] bg-[#131519] py-2 pl-8 pr-3 text-xs text-[#F7F5EE] placeholder:text-[#6E7582] focus:border-[#FF7135] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1 rounded-lg border border-[#191B16] bg-[#131519] p-1">
                <button
                  type="button"
                  onClick={() => setReadinessFilter('all')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    readinessFilter === 'all'
                      ? 'bg-[#191B16] text-[#F7F5EE]'
                      : 'text-[#9A9E96] hover:text-[#F7F5EE]'
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setReadinessFilter('review')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    readinessFilter === 'review'
                      ? 'bg-[#191B16] text-[#F7F5EE]'
                      : 'text-[#9A9E96] hover:text-[#F7F5EE]'
                  }`}
                >
                  Needs Clarity
                </button>
                <button
                  type="button"
                  onClick={() => setReadinessFilter('ready')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    readinessFilter === 'ready'
                      ? 'bg-[#191B16] text-[#F7F5EE]'
                      : 'text-[#9A9E96] hover:text-[#F7F5EE]'
                  }`}
                >
                  Scoping Ready
                </button>
              </div>
            </div>
          )}
        </div>

        {isLoadingCloud && projects.length === 0 ? (
          <div className="rounded-xl border border-[#191B16] bg-[#131519] p-6 space-y-3">
            <div className="h-4 w-48 animate-pulse rounded bg-[#1E2128]" />
            <div className="h-3 w-full animate-pulse rounded bg-[#1A1D24]" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-[#1A1D24]" />
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#2C303A] bg-[#111317] px-6 py-14 text-center">
            <h3 className="font-display text-lg font-medium text-[#F7F5EE]">
              No analyzed projects yet
            </h3>
            <p className="mx-auto mt-2 max-w-md text-sm text-[#9A9E96]">
              Paste a vague client email, RFP, or upload discovery documents to extract
              confirmed requirements, detect conflicts, and generate an editable brief.
            </p>
            <button
              type="button"
              onClick={onStartNewAnalysis}
              className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#FF7135] px-4 py-2.5 text-sm font-semibold text-[#080908] transition-colors hover:bg-[#FF7135]"
            >
              <FilePlus2 className="h-4 w-4" />
              Analyze First Client Request
            </button>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div className="rounded-xl border border-[#191B16] bg-[#131519] px-6 py-10 text-center">
            <p className="text-sm text-[#9A9E96]">
              No saved briefs match your current filter.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredProjects.map((project) => {
              const { brief } = project;
              const live = computeLiveReadiness(brief);
              const doneCount = brief.functionalDeliverables.filter(
                (d) => d.completed
              ).length;
              const totalDel = brief.functionalDeliverables.length;
              const pct = totalDel > 0 ? Math.round((doneCount / totalDel) * 100) : 0;
              const isDeleting = confirmDeleteId === project.id;

              return (
                <SpatialCard
                  key={project.id}
                  tiltIntensity="subtle"
                  className="px-5 py-4"
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div
                      onClick={() => onOpenProject(project.id)}
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9A9E96]">
                        <span className="font-medium text-[#FF7135]">
                          {brief.clientName}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{live.verdict}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(project.updatedAt).toLocaleDateString()}
                        </span>
                      </div>

                      <h3 className="mt-1 truncate font-display text-base font-semibold text-[#F7F5EE]">
                        {brief.projectTitle}
                      </h3>

                      <p className="mt-1 line-clamp-1 text-xs text-[#9A9E96]">
                        {brief.executiveSummary}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-5 sm:gap-6">
                      <div className="text-left sm:text-right">
                        <span className="block text-[11px] text-[#7B8290]">
                          Readiness
                        </span>
                        <span className="font-mono text-sm font-semibold tabular-nums text-[#FF7135]">
                          {live.adjustedScore}/100
                        </span>
                      </div>

                      <div className="text-left sm:text-right">
                        <span className="block text-[11px] text-[#7B8290]">
                          Deliverables
                        </span>
                        <span className="font-mono text-sm font-medium tabular-nums text-[#F7F5EE]">
                          {doneCount}/{totalDel} ({pct}%)
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenProject(project.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#2B2F38] bg-[#1A1D23] px-3 py-1.5 text-xs font-medium text-[#F7F5EE] transition-colors hover:border-[#FF7135]/60 hover:text-[#FF7135] whitespace-nowrap shrink-0"
                        >
                          Open Brief
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        </button>

                        {isDeleting ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteProject(project.id);
                                setConfirmDeleteId(null);
                              }}
                              className="rounded-lg bg-red-500/20 px-2.5 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/30 whitespace-nowrap"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-lg px-2 py-1.5 text-xs text-[#9A9E96] hover:text-[#F7F5EE]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(project.id)}
                            title="Delete project"
                            className="rounded-lg p-2 text-[#7B8290] transition-colors hover:bg-[#22252C] hover:text-red-400"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </SpatialCard>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
