import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckSquare,
  Copy,
  Download,
  FileText,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  evaluateEditedEvidence,
  findHighlightSpanInSource,
  getNextReqCode,
  inferNfrCategory,
  inferRequirementType,
  normalizeOptionalCriteriaList,
  reconcileRiskAfterEvidenceEdit,
  sanitizeBriefRelationships,
  type SourceHighlightSpan,
} from '../lib/evidence.ts';
import { exportBriefToPdf, formatBriefAsMarkdown } from '../lib/exportBrief.ts';
import {
  getFirebaseAuthHeaders,
  isFirestoreAssumptionsConstraintsEnabled,
} from '../lib/firebase.ts';
import { computeLiveReadiness } from '../lib/readiness.ts';
import type {
  AmbiguousRequirement,
  AnalysisBrief,
  BriefConflict,
  ClarivoProject,
  ClientQuestion,
  ConfirmedRequirement,
  DeliverablePhase,
  EvidenceVerificationStatus,
  FunctionalDeliverable,
  ImpactLevel,
  MissingRequirement,
  NfrCategory,
  PriorityLevel,
  QuestionPriority,
  RequirementType,
  ReviewStatus,
  ScopeChangeProposal,
  ScopeRiskItem,
} from '../types/clarivo.ts';
import { ReadinessGauge } from './ReadinessGauge.tsx';
import { ScopeRiskRadar } from './ScopeRiskRadar.tsx';
import { SpatialCard } from './SpatialCard.tsx';
import { AssumptionsConstraintsPanel } from './workspace/AssumptionsConstraintsPanel.tsx';
import { ChangeImpactPanel } from './workspace/ChangeImpactPanel.tsx';
import { ClientPortalModal } from './workspace/ClientPortalModal.tsx';
import { ConflictsPanel } from './workspace/ConflictsPanel.tsx';
import { DependenciesPanel } from './workspace/DependenciesPanel.tsx';
import { EvidenceBadges } from './workspace/EvidenceBadges.tsx';
import { ScenarioSimulator } from './workspace/ScenarioSimulator.tsx';
import { SmartSuggestionsPanel } from './workspace/SmartSuggestionsPanel.tsx';
import { TestCasesPanel } from './workspace/TestCasesPanel.tsx';
import { TraceabilityPanel } from './workspace/TraceabilityPanel.tsx';

interface BriefWorkspaceProps {
  project: ClarivoProject;
  initialTab?: WorkspaceTab;
  onUpdateBrief: (updater: (prev: AnalysisBrief) => AnalysisBrief) => void;
  onBackToDashboard: () => void;
  onReanalyzeSource: (project: ClarivoProject) => void;
  syncStatusLabel?: string;
}

export type WorkspaceTab =
  | 'overview'
  | 'requirements'
  | 'assumptions'
  | 'conflicts'
  | 'questions'
  | 'traceability'
  | 'change-impact'
  | 'dependencies'
  | 'test-cases'
  | 'deliverables';
type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected';

const REQUIREMENT_TYPES: RequirementType[] = ['Functional', 'Non-Functional', 'Constraint'];
const NFR_CATEGORIES: NfrCategory[] = [
  'Security',
  'Performance',
  'Scalability',
  'Availability',
  'Compliance',
  'Compatibility',
  'Accessibility',
  'Observability',
  'Data',
  'General',
];

function applyCleanPatch<T extends object>(item: T, patch: Partial<T>): T {
  const next = { ...item, ...patch } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) {
      delete next[key];
    }
  }
  return next as T;
}

function renderHighlightedSource(
  rawInput: string,
  highlightSpan: SourceHighlightSpan | null,
  markRef: React.RefObject<HTMLElement | null>
) {
  if (!highlightSpan) {
    return rawInput;
  }

  const before = rawInput.slice(0, highlightSpan.start);
  const match = rawInput.slice(highlightSpan.start, highlightSpan.end);
  const after = rawInput.slice(highlightSpan.end);
  const markClass =
    highlightSpan.matchType === 'verbatim'
      ? 'rounded bg-emerald-500/25 px-1 py-0.5 text-[#F7F5EE] ring-1 ring-emerald-400/50'
      : 'rounded bg-[#FF963D]/25 px-1 py-0.5 text-[#F7F5EE] ring-1 ring-[#FF963D]/50';

  return (
    <>
      {before}
      <mark ref={markRef} className={markClass}>
        {match}
      </mark>
      {after}
    </>
  );
}

export function BriefWorkspace({
  project,
  initialTab = 'overview',
  onUpdateBrief,
  onBackToDashboard,
  onReanalyzeSource,
  syncStatusLabel = 'Auto-saved locally',
}: BriefWorkspaceProps) {
  const { brief } = project;
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(initialTab);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [copied, setCopied] = useState(false);
  const [showPortalModal, setShowPortalModal] = useState(false);
  const [showSourceDrawer, setShowSourceDrawer] = useState(false);
  const [inspectedEvidence, setInspectedEvidence] = useState<{
    quote: string;
    status?: EvidenceVerificationStatus;
    sourceDocument?: string;
  } | null>(null);
  const [reevaluatingQId, setReevaluatingQId] = useState<string | null>(null);
  const [questionImpactNote, setQuestionImpactNote] = useState<Record<string, string>>({});
  const sourceDrawerRef = useRef<HTMLDivElement | null>(null);
  const highlightMarkRef = useRef<HTMLElement | null>(null);

  const highlightSpan = useMemo(
    () =>
      inspectedEvidence &&
      inspectedEvidence.status !== 'scope_change_derived' &&
      inspectedEvidence.status !== 'unverified_needs_review'
        ? findHighlightSpanInSource(project.rawInput, inspectedEvidence.quote)
        : null,
    [project.rawInput, inspectedEvidence]
  );

  useEffect(() => {
    if (showSourceDrawer && highlightSpan && highlightMarkRef.current) {
      highlightMarkRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [showSourceDrawer, highlightSpan]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, project.id]);

  // Header & Summary inline editing state
  const [editingHeader, setEditingHeader] = useState(false);
  const [draftProjectTitle, setDraftProjectTitle] = useState(brief.projectTitle);
  const [draftClientName, setDraftClientName] = useState(brief.clientName);

  const [editingSummary, setEditingSummary] = useState(false);
  const [draftSummary, setDraftSummary] = useState(brief.executiveSummary);
  const [draftObjectives, setDraftObjectives] = useState(
    brief.projectObjectives.join('\n')
  );
  const [draftTargetUsers, setDraftTargetUsers] = useState(
    brief.targetUsers.join(', ')
  );
  const [draftInScope, setDraftInScope] = useState(brief.inScope.join('\n'));
  const [draftOutScope, setDraftOutScope] = useState(brief.outOfScope.join('\n'));

  // Inline item edit states
  const [editingItemKey, setEditingItemKey] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editSecondary, setEditSecondary] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editEvidence, setEditEvidence] = useState('');
  const [editPriority, setEditPriority] = useState<string>('');
  const [editReqType, setEditReqType] = useState<RequirementType>('Functional');
  const [editNfrCategory, setEditNfrCategory] = useState<NfrCategory>('General');
  const [editCriteriaText, setEditCriteriaText] = useState('');

  // Quick inline client response editor per question
  const [answeringQuestionId, setAnsweringQuestionId] = useState<string | null>(null);
  const [draftAnswerNote, setDraftAnswerNote] = useState('');

  // Add item forms
  const [showAddReq, setShowAddReq] = useState(false);
  const [newReqTitle, setNewReqTitle] = useState('');
  const [newReqDesc, setNewReqDesc] = useState('');
  const [newReqCategory, setNewReqCategory] = useState('Functional');
  const [newReqPriority, setNewReqPriority] = useState<PriorityLevel>('Must-Have');
  const [newReqType, setNewReqType] = useState<RequirementType>('Functional');
  const [newReqNfrCategory, setNewReqNfrCategory] = useState<NfrCategory>('General');
  const [newReqCriteriaText, setNewReqCriteriaText] = useState('');

  const [showAddMissing, setShowAddMissing] = useState(false);
  const [newMissTitle, setNewMissTitle] = useState('');
  const [newMissDesc, setNewMissDesc] = useState('');
  const [newMissRationale, setNewMissRationale] = useState('');
  const [newMissCategory, setNewMissCategory] = useState('Technical & Security');
  const [newMissImpact, setNewMissImpact] = useState<ImpactLevel>('High');
  const [newMissType, setNewMissType] = useState<RequirementType>('Non-Functional');
  const [newMissNfrCategory, setNewMissNfrCategory] = useState<NfrCategory>('Security');

  const [showAddQuestion, setShowAddQuestion] = useState(false);
  const [newQText, setNewQText] = useState('');
  const [newQPriority, setNewQPriority] = useState<QuestionPriority>('P1');
  const [newQStakeholder, setNewQStakeholder] = useState('Product Owner');
  const [newQContext, setNewQContext] = useState('');

  const [showAddDeliverable, setShowAddDeliverable] = useState(false);
  const [newDelTitle, setNewDelTitle] = useState('');
  const [newDelDesc, setNewDelDesc] = useState('');
  const [newDelCriteria, setNewDelCriteria] = useState('');
  const [newDelPhase, setNewDelPhase] = useState<DeliverablePhase>('Phase 2: Core Build');

  const liveReadiness = useMemo(() => computeLiveReadiness(brief), [brief]);

  const deliverablesStats = useMemo(() => {
    const total = brief.functionalDeliverables.length;
    const completed = brief.functionalDeliverables.filter((d) => d.completed).length;
    const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, pct };
  }, [brief.functionalDeliverables]);

  const requirementCounts = useMemo(() => {
    const confirmed = brief.confirmedRequirements.filter(
      (r) => r.status !== 'rejected'
    ).length;
    const ambiguous = brief.ambiguousRequirements.filter(
      (r) => r.status !== 'rejected'
    ).length;
    const missing = brief.missingRequirements.filter(
      (r) => r.status !== 'rejected'
    ).length;
    return { confirmed, ambiguous, missing };
  }, [brief]);

  const inspectEvidenceQuote = (
    quote: string,
    status?: EvidenceVerificationStatus,
    sourceDocument?: string
  ) => {
    setInspectedEvidence({ quote, status, sourceDocument });
    setShowSourceDrawer(true);
    window.setTimeout(() => {
      sourceDrawerRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
      if (highlightMarkRef.current) {
        highlightMarkRef.current.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }
    }, 60);
  };

  const handleCopyBrief = async () => {
    const markdown = formatBriefAsMarkdown(project);
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = markdown;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  const handleSaveHeader = () => {
    if (!draftProjectTitle.trim()) return;
    onUpdateBrief((prev) => ({
      ...prev,
      projectTitle: draftProjectTitle.trim(),
      clientName: draftClientName.trim() || prev.clientName,
    }));
    setEditingHeader(false);
  };

  const handleSaveSummary = () => {
    if (!draftSummary.trim()) return;
    const objectivesList = draftObjectives
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const targetUsersList = draftTargetUsers
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const inScopeList = draftInScope
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const outScopeList = draftOutScope
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    onUpdateBrief((prev) => ({
      ...prev,
      executiveSummary: draftSummary.trim(),
      projectObjectives: objectivesList,
      targetUsers: targetUsersList.length > 0 ? targetUsersList : prev.targetUsers,
      inScope: inScopeList.length > 0 ? inScopeList : prev.inScope,
      outOfScope: outScopeList,
    }));
    setEditingSummary(false);
  };

  const filterByStatus = <T extends { status: ReviewStatus }>(items: T[]): T[] => {
    if (statusFilter === 'all') return items;
    return items.filter((item) => item.status === statusFilter);
  };

  const handleApproveAllConfirmed = () => {
    onUpdateBrief((prev) => ({
      ...prev,
      confirmedRequirements: prev.confirmedRequirements.map((r) =>
        r.status === 'pending' ? { ...r, status: 'approved' } : r
      ),
    }));
  };

  const updateConfirmed = (id: string, patch: Partial<ConfirmedRequirement>) => {
    onUpdateBrief((prev) => ({
      ...prev,
      confirmedRequirements: prev.confirmedRequirements.map((r) =>
        r.id === id ? applyCleanPatch(r, patch) : r
      ),
    }));
  };

  const updateAmbiguous = (id: string, patch: Partial<AmbiguousRequirement>) => {
    onUpdateBrief((prev) => ({
      ...prev,
      ambiguousRequirements: prev.ambiguousRequirements.map((r) =>
        r.id === id ? applyCleanPatch(r, patch) : r
      ),
    }));
  };

  const updateMissing = (id: string, patch: Partial<MissingRequirement>) => {
    onUpdateBrief((prev) => ({
      ...prev,
      missingRequirements: prev.missingRequirements.map((r) =>
        r.id === id ? applyCleanPatch(r, patch) : r
      ),
    }));
  };

  const updateQuestion = (id: string, patch: Partial<ClientQuestion>) => {
    onUpdateBrief((prev) => ({
      ...prev,
      prioritisedQuestions: prev.prioritisedQuestions.map((q) =>
        q.id === id ? { ...q, ...patch } : q
      ),
    }));
  };

  const updateDeliverable = (id: string, patch: Partial<FunctionalDeliverable>) => {
    onUpdateBrief((prev) => ({
      ...prev,
      functionalDeliverables: prev.functionalDeliverables.map((d) =>
        d.id === id ? { ...d, ...patch } : d
      ),
    }));
  };

  const deleteDeliverable = (id: string) => {
    onUpdateBrief((prev) => ({
      ...prev,
      functionalDeliverables: prev.functionalDeliverables.filter((d) => d.id !== id),
    }));
  };

  const handleAddConfirmedReq = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newReqTitle.trim() || !newReqDesc.trim()) return;
    const acceptanceCriteria = normalizeOptionalCriteriaList(
      newReqCriteriaText.split('\n')
    );
    onUpdateBrief((prev) => {
      const item: ConfirmedRequirement = {
        id: `req-custom-${Date.now()}`,
        reqCode: getNextReqCode(prev),
        title: newReqTitle.trim(),
        description: newReqDesc.trim(),
        category: newReqCategory.trim() || 'Functional',
        requirementType: newReqType,
        ...(newReqType === 'Non-Functional'
          ? { nfrCategory: newReqNfrCategory }
          : {}),
        ...(acceptanceCriteria ? { acceptanceCriteria } : {}),
        priority: newReqPriority,
        evidenceQuote: 'Added manually during brief refinement.',
        evidenceVerified: false,
        evidenceStatus: 'unverified_needs_review',
        classification: 'Inferred',
        interpretationConfidence: 'Low',
        status: 'approved',
      };
      return {
        ...prev,
        confirmedRequirements: [item, ...prev.confirmedRequirements],
      };
    });
    setNewReqTitle('');
    setNewReqDesc('');
    setNewReqType('Functional');
    setNewReqNfrCategory('General');
    setNewReqCriteriaText('');
    setShowAddReq(false);
  };

  const handleAddMissingReq = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMissTitle.trim() || !newMissDesc.trim()) return;
    onUpdateBrief((prev) => {
      const item: MissingRequirement = {
        id: `miss-custom-${Date.now()}`,
        reqCode: getNextReqCode(prev),
        title: newMissTitle.trim(),
        description: newMissDesc.trim(),
        rationale:
          newMissRationale.trim() ||
          'Identified during engineering architecture review.',
        impact: newMissImpact,
        category: newMissCategory.trim() || 'Technical & Security',
        requirementType: newMissType,
        ...(newMissType === 'Non-Functional'
          ? { nfrCategory: newMissNfrCategory }
          : {}),
        classification: 'Missing',
        interpretationConfidence: 'Medium',
        status: 'approved',
      };
      return {
        ...prev,
        missingRequirements: [item, ...prev.missingRequirements],
      };
    });
    setNewMissTitle('');
    setNewMissDesc('');
    setNewMissRationale('');
    setNewMissType('Non-Functional');
    setNewMissNfrCategory('Security');
    setShowAddMissing(false);
  };

  const handleAddQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQText.trim()) return;
    const item: ClientQuestion = {
      id: `q-custom-${Date.now()}`,
      question: newQText.trim(),
      priority: newQPriority,
      targetStakeholder: newQStakeholder.trim() || 'Product Owner',
      context: newQContext.trim() || 'Clarification added by technical lead.',
      status: 'approved',
    };
    onUpdateBrief((prev) => ({
      ...prev,
      prioritisedQuestions: [item, ...prev.prioritisedQuestions],
    }));
    setNewQText('');
    setNewQContext('');
    setShowAddQuestion(false);
  };

  const handleAddDeliverable = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDelTitle.trim() || !newDelDesc.trim()) return;
    const item: FunctionalDeliverable = {
      id: `del-custom-${Date.now()}`,
      title: newDelTitle.trim(),
      description: newDelDesc.trim(),
      acceptanceCriteria:
        newDelCriteria.trim() || 'Verified in staging against functional requirements.',
      phase: newDelPhase,
      completed: false,
    };
    onUpdateBrief((prev) => ({
      ...prev,
      functionalDeliverables: [...prev.functionalDeliverables, item],
    }));
    setNewDelTitle('');
    setNewDelDesc('');
    setNewDelCriteria('');
    setShowAddDeliverable(false);
  };

  const renderStatusText = (status: ReviewStatus) => {
    if (status === 'approved') return <span className="text-emerald-400">Approved</span>;
    if (status === 'rejected') return <span className="text-[#7B8290]">Rejected</span>;
    return <span className="text-[#FF7135]">Pending Review</span>;
  };

  return (
    <div className="space-y-6">
      {/* Workspace Header & Actions */}
      <div className="flex flex-col gap-4 border-b border-white/[0.06] pb-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9A9E96] transition-colors hover:text-[#F7F5EE]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Projects
          </button>

          {editingHeader ? (
            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <input
                type="text"
                value={draftProjectTitle}
                onChange={(e) => setDraftProjectTitle(e.target.value)}
                className="surface-well flex-1 rounded-lg border-[#FF7135]/50 px-3 py-1.5 font-display text-xl font-semibold text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                placeholder="Project Title"
              />
              <input
                type="text"
                value={draftClientName}
                onChange={(e) => setDraftClientName(e.target.value)}
                className="surface-well sm:w-52 rounded-lg px-3 py-1.5 text-sm text-[#FF7135] focus:border-[#FF7135] focus:outline-none"
                placeholder="Client Name"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveHeader}
                  className="rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-3 py-1.5 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] active:scale-[0.98]"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDraftProjectTitle(brief.projectTitle);
                    setDraftClientName(brief.clientName);
                    setEditingHeader(false);
                  }}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-[#9A9E96] hover:text-[#F7F5EE]"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#9A9E96]">
                <span className="font-medium text-[#FF7135]">{brief.clientName}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Updated{' '}
                  {new Date(project.updatedAt).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
                <span aria-hidden="true">·</span>
                <span>{syncStatusLabel}</span>
              </div>
              <div className="mt-1 flex items-center gap-2.5">
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[#F7F5EE] sm:text-3xl">
                  {brief.projectTitle}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setDraftProjectTitle(brief.projectTitle);
                    setDraftClientName(brief.clientName);
                    setEditingHeader(true);
                  }}
                  title="Edit project title and client"
                  className="rounded-md p-1.5 text-[#7B8290] transition-colors hover:bg-[#181B20] hover:text-[#F7F5EE]"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setShowSourceDrawer((prev) => !prev);
              if (showSourceDrawer) setInspectedEvidence(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#12141A] px-3 py-2 text-xs font-medium text-[#F7F5EE] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-white/20 hover:text-[#F7F5EE] active:scale-[0.98] whitespace-nowrap shrink-0"
          >
            <FileText className="h-3.5 w-3.5" />
            {showSourceDrawer ? 'Hide Source Email' : 'View Source Email'}
          </button>

          <button
            type="button"
            onClick={() => onReanalyzeSource(project)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#12141A] px-3 py-2 text-xs font-medium text-[#F7F5EE] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-white/20 hover:text-[#F7F5EE] active:scale-[0.98] whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Re-analyze
          </button>

          <button
            type="button"
            onClick={handleCopyBrief}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#12141A] px-3.5 py-2 text-xs font-medium text-[#F7F5EE] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-[#FF7135]/50 hover:text-[#FF7135] active:scale-[0.98] whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Copied Brief
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Brief
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowPortalModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#FF7135]/35 bg-[#11130F] px-3 py-2 text-xs font-medium text-[#FF7135] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-[#FF7135] hover:bg-[#171C28] active:scale-[0.98] whitespace-nowrap shrink-0"
          >
            <Share2 className="h-3.5 w-3.5" />
            Client Portal
          </button>

          <button
            type="button"
            onClick={() => exportBriefToPdf(project)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-4 py-2 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_8px_20px_-6px_rgba(214,184,124,0.45)] transition-all hover:brightness-105 active:scale-[0.985] whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Download PDF
          </button>
        </div>
      </div>

      {/* Collapsible Original Client Email Drawer */}
      {showSourceDrawer && (
        <div
          ref={sourceDrawerRef}
          className="surface-tactile rounded-xl p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#F7F5EE]">
                Original Client Input (Evidence Source)
                {inspectedEvidence?.sourceDocument && (
                  <span className="ml-2 font-mono text-[11px] font-normal text-[#9A9E96]">
                    · {inspectedEvidence.sourceDocument}
                  </span>
                )}
              </h2>
              {inspectedEvidence && (
                <div className="mt-1 space-y-0.5 text-xs">
                  {inspectedEvidence.status === 'scope_change_derived' ? (
                    <p className="text-[#D0FF69]">
                      Scope Change Derived — originated from an accepted change proposal, not the initial client text.
                    </p>
                  ) : highlightSpan?.matchType === 'verbatim' ? (
                    <p className="text-emerald-300">
                      Exact verbatim quotation highlighted in source text.
                    </p>
                  ) : highlightSpan?.matchType === 'paraphrase' ? (
                    <>
                      <p className="text-[#FFB067]">
                        Paraphrase matched — highlighting best-matching source passage (not a verbatim quote).
                      </p>
                      <p className="text-[11px] italic text-[#9A9E96]">
                        Brief quote: &ldquo;{inspectedEvidence.quote}&rdquo;
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="text-amber-300">
                        No matching passage found in source — unverified evidence requires human review.
                      </p>
                      <p className="text-[11px] italic text-[#9A9E96]">
                        Searched quote: &ldquo;{inspectedEvidence.quote}&rdquo;
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="flex items-center gap-3">
              {inspectedEvidence && (
                <button
                  type="button"
                  onClick={() => setInspectedEvidence(null)}
                  className="text-xs text-[#9A9E96] hover:text-[#F7F5EE]"
                >
                  Clear highlight
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setShowSourceDrawer(false);
                  setInspectedEvidence(null);
                }}
                className="text-xs text-[#9A9E96] hover:text-[#F7F5EE]"
              >
                Close
              </button>
            </div>
          </div>
          <pre className="surface-well mt-3 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg p-3.5 font-sans text-xs leading-relaxed text-[#B6BCC8]">
            {renderHighlightedSource(project.rawInput, highlightSpan, highlightMarkRef)}
          </pre>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] pb-3.5">
        <nav
          aria-label="Brief sections"
          className="surface-well flex flex-wrap items-center gap-1 rounded-xl p-1"
        >
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
              activeTab === 'overview'
                ? 'bg-gradient-to-b from-[#FF7135] to-[#FF963D] text-[#080908] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_12px_-3px_rgba(214,184,124,0.4)]'
                : 'text-[#9A9E96] hover:text-[#F7F5EE]'
            }`}
          >
            Overview &amp; Risk Radar
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('requirements')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
              activeTab === 'requirements'
                ? 'bg-gradient-to-b from-[#FF7135] to-[#FF963D] text-[#080908] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_12px_-3px_rgba(214,184,124,0.4)]'
                : 'text-[#9A9E96] hover:text-[#F7F5EE]'
            }`}
          >
            Requirements (
            {requirementCounts.confirmed +
              requirementCounts.ambiguous +
              requirementCounts.missing}
            )
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('assumptions')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
              activeTab === 'assumptions'
                ? 'bg-gradient-to-b from-[#FF7135] to-[#FF963D] text-[#080908] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_12px_-3px_rgba(214,184,124,0.4)]'
                : 'text-[#9A9E96] hover:text-[#F7F5EE]'
            }`}
          >
            Assumptions &amp; Constraints (
            {(brief.assumptions || []).length + (brief.constraints || []).length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('conflicts')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
              activeTab === 'conflicts'
                ? 'bg-gradient-to-b from-[#FF7135] to-[#FF963D] text-[#080908] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_12px_-3px_rgba(214,184,124,0.4)]'
                : 'text-[#9A9E96] hover:text-[#F7F5EE]'
            }`}
          >
            Conflicts ({(brief.conflicts || []).length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('questions')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
              activeTab === 'questions'
                ? 'bg-gradient-to-b from-[#FF7135] to-[#FF963D] text-[#080908] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_12px_-3px_rgba(214,184,124,0.4)]'
                : 'text-[#9A9E96] hover:text-[#F7F5EE]'
            }`}
          >
            Client Questions (
            {brief.prioritisedQuestions.filter((q) => q.status !== 'rejected').length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('change-impact')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
              activeTab === 'change-impact'
                ? 'bg-gradient-to-b from-[#FF7135] to-[#FF963D] text-[#080908] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_12px_-3px_rgba(214,184,124,0.4)]'
                : 'text-[#9A9E96] hover:text-[#F7F5EE]'
            }`}
          >
            Change Impact ({(brief.changeProposals || []).length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('traceability')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
              activeTab === 'traceability'
                ? 'bg-gradient-to-b from-[#FF7135] to-[#FF963D] text-[#080908] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_12px_-3px_rgba(214,184,124,0.4)]'
                : 'text-[#9A9E96] hover:text-[#F7F5EE]'
            }`}
          >
            Traceability
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('dependencies')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
              activeTab === 'dependencies'
                ? 'bg-gradient-to-b from-[#FF7135] to-[#FF963D] text-[#080908] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_12px_-3px_rgba(214,184,124,0.4)]'
                : 'text-[#9A9E96] hover:text-[#F7F5EE]'
            }`}
          >
            Dependencies ({(brief.dependencies || []).length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('test-cases')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
              activeTab === 'test-cases'
                ? 'bg-gradient-to-b from-[#FF7135] to-[#FF963D] text-[#080908] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_12px_-3px_rgba(214,184,124,0.4)]'
                : 'text-[#9A9E96] hover:text-[#F7F5EE]'
            }`}
          >
            Test Cases ({(brief.testCases || []).length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('deliverables')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-all active:scale-[0.985] whitespace-nowrap shrink-0 ${
              activeTab === 'deliverables'
                ? 'bg-gradient-to-b from-[#FF7135] to-[#FF963D] text-[#080908] font-semibold shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_4px_12px_-3px_rgba(214,184,124,0.4)]'
                : 'text-[#9A9E96] hover:text-[#F7F5EE]'
            }`}
          >
            Deliverables ({deliverablesStats.completed}/{deliverablesStats.total})
          </button>
        </nav>

        {(activeTab === 'requirements' || activeTab === 'questions') && (
          <div className="surface-well flex items-center gap-1 rounded-xl p-1">
            {(['all', 'pending', 'approved', 'rejected'] as StatusFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setStatusFilter(f)}
                className={`rounded-lg px-2.5 py-1 text-xs capitalize transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === f
                    ? 'border border-white/10 bg-[#1B1F27] text-[#F7F5EE] font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                    : 'text-[#9A9E96] hover:text-[#F7F5EE]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* TAB 1: OVERVIEW & RISK RADAR */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
            <div className="lg:col-span-6">
              <ReadinessGauge
                readiness={liveReadiness}
                rationale={brief.readinessRationale}
              />
            </div>

            <div className="lg:col-span-6">
              <SpatialCard
                tiltIntensity={editingSummary ? 'none' : 'subtle'}
                className="h-full p-6"
              >
                <div className="flex items-center justify-between gap-4">
                  <h3 className="font-display text-base font-semibold text-[#F7F5EE]">
                    Executive Brief, Objectives &amp; Scope
                  </h3>
                  {!editingSummary && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftSummary(brief.executiveSummary);
                        setDraftObjectives(brief.projectObjectives.join('\n'));
                        setDraftTargetUsers(brief.targetUsers.join(', '));
                        setDraftInScope(brief.inScope.join('\n'));
                        setDraftOutScope(brief.outOfScope.join('\n'));
                        setEditingSummary(true);
                      }}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#FF7135] hover:text-[#FF7135]"
                    >
                      <Pencil className="h-3 w-3" />
                      Edit Brief
                    </button>
                  )}
                </div>

                {editingSummary ? (
                  <div className="mt-4 space-y-3">
                    <div>
                      <label className="block text-xs text-[#9A9E96]">
                        Executive Summary
                      </label>
                      <textarea
                        rows={3}
                        value={draftSummary}
                        onChange={(e) => setDraftSummary(e.target.value)}
                        className="surface-well mt-1 w-full rounded-lg p-2.5 text-sm text-[#F7F5EE] focus:border-[#FF7135]/60 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#9A9E96]">
                        Project Objectives (one per line)
                      </label>
                      <textarea
                        rows={3}
                        value={draftObjectives}
                        onChange={(e) => setDraftObjectives(e.target.value)}
                        placeholder="Add measurable project objectives..."
                        className="surface-well mt-1 w-full rounded-lg p-2.5 text-xs text-[#F7F5EE] focus:border-[#FF7135]/60 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-[#9A9E96]">
                        Target Users (comma separated)
                      </label>
                      <input
                        type="text"
                        value={draftTargetUsers}
                        onChange={(e) => setDraftTargetUsers(e.target.value)}
                        className="surface-well mt-1 w-full rounded-lg px-2.5 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135]/60 focus:outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs text-[#9A9E96]">
                          In Scope (one per line)
                        </label>
                        <textarea
                          rows={4}
                          value={draftInScope}
                          onChange={(e) => setDraftInScope(e.target.value)}
                          className="surface-well mt-1 w-full rounded-lg p-2.5 text-xs text-[#F7F5EE] focus:border-[#FF7135]/60 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-[#9A9E96]">
                          Out of Scope (one per line)
                        </label>
                        <textarea
                          rows={4}
                          value={draftOutScope}
                          onChange={(e) => setDraftOutScope(e.target.value)}
                          className="surface-well mt-1 w-full rounded-lg p-2.5 text-xs text-[#F7F5EE] focus:border-[#FF7135]/60 focus:outline-none"
                        />
                      </div>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingSummary(false)}
                        className="rounded-lg px-3 py-1.5 text-xs text-[#9A9E96] hover:text-[#F7F5EE]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveSummary}
                        className="rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-3.5 py-1.5 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] active:scale-[0.98]"
                      >
                        Save Brief
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 space-y-4">
                    <p className="text-sm leading-relaxed text-[#C9C5BC]">
                      {brief.executiveSummary}
                    </p>

                    {brief.projectObjectives.length > 0 && (
                      <div className="border-t border-white/[0.06] pt-3.5">
                        <p className="text-xs font-medium text-[#FF7135]">
                          Project Objectives
                        </p>
                        <ul className="mt-2 space-y-1.5 text-xs text-[#F7F5EE]">
                          {brief.projectObjectives.map((obj, idx) => (
                            <li key={idx} className="leading-relaxed">
                              <span className="font-mono text-[#9A9E96]">
                                {String(idx + 1).padStart(2, '0')}.
                              </span>{' '}
                              {obj}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="text-xs text-[#9A9E96]">
                      <span className="font-medium text-[#F7F5EE]">Target Users: </span>
                      {brief.targetUsers.join(' · ')}
                    </div>

                    <div className="grid grid-cols-1 gap-4 border-t border-white/[0.06] pt-4 sm:grid-cols-2">
                      <div>
                        <p className="text-xs font-medium text-[#FF7135]">
                          Confirmed In Scope
                        </p>
                        <ul className="mt-2 space-y-1.5 text-xs text-[#B6BCC8]">
                          {brief.inScope.map((item, idx) => (
                            <li key={idx} className="leading-relaxed">
                              — {item}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className="text-xs font-medium text-[#9A9E96]">
                          Explicitly Out of Scope / Proposed Phase 2
                        </p>
                        <ul className="mt-2 space-y-1.5 text-xs text-[#9A9E96]">
                          {brief.outOfScope.length > 0 ? (
                            brief.outOfScope.map((item, idx) => (
                              <li key={idx} className="leading-relaxed">
                                — {item}
                              </li>
                            ))
                          ) : (
                            <li>No explicit exclusions or Phase 2 deferrals stated.</li>
                          )}
                        </ul>
                      </div>
                    </div>
                    {(brief.ambiguousRequirements.some((a) => a.status === 'pending') ||
                      brief.missingRequirements.some((m) => m.status === 'pending')) && (
                      <div className="border-t border-white/[0.06] pt-3">
                        <p className="text-xs font-medium text-amber-300">
                          Unconfirmed / Requires Clarification
                        </p>
                        <ul className="mt-1.5 space-y-1 text-xs text-[#B6BCC8]">
                          {[
                            ...brief.ambiguousRequirements
                              .filter((a) => a.status === 'pending')
                              .map((a) => `${a.reqCode ? `${a.reqCode} · ` : ''}${a.title}`),
                            ...brief.missingRequirements
                              .filter((m) => m.status === 'pending')
                              .map((m) => `${m.reqCode ? `${m.reqCode} · ` : ''}${m.title}`),
                          ]
                            .slice(0, 6)
                            .map((label, idx) => (
                              <li key={idx} className="leading-relaxed">
                                — {label}
                              </li>
                            ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </SpatialCard>
            </div>
          </div>

          {(brief.documents || []).length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.07] bg-[#0D1119] px-4 py-2.5 text-xs">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#6E91B8]">
                Source Documents:
              </span>
              {(brief.documents || []).map((docMeta) => (
                <span
                  key={docMeta.id}
                  className="rounded border border-white/10 bg-[#121622] px-2 py-0.5 text-[11px] text-[#F7F5EE]"
                >
                  {docMeta.name} ({docMeta.format})
                </span>
              ))}
            </div>
          )}

          <SmartSuggestionsPanel
            suggestions={brief.suggestions || []}
            onUpdateSuggestion={(id, patch) =>
              onUpdateBrief((prev) => ({
                ...prev,
                suggestions: (prev.suggestions || []).map((s) =>
                  s.id === id ? { ...s, ...patch } : s
                ),
              }))
            }
            onAddSuggestion={(sug) =>
              onUpdateBrief((prev) => ({
                ...prev,
                suggestions: [sug, ...(prev.suggestions || [])],
              }))
            }
          />

          <ScenarioSimulator brief={brief} />

          <ScopeRiskRadar
            dimensions={brief.riskRadar}
            risks={brief.scopeRisks}
            rawInput={project.rawInput}
            onInspectEvidence={inspectEvidenceQuote}
            onUpdateRisk={(riskId, patch) =>
              onUpdateBrief((prev) =>
                'evidenceQuote' in patch
                  ? reconcileRiskAfterEvidenceEdit(prev, riskId, patch, project.rawInput)
                  : {
                      ...prev,
                      scopeRisks: prev.scopeRisks.map((r) =>
                        r.id === riskId ? applyCleanPatch(r, patch) : r
                      ),
                    }
              )
            }
            onAddRisk={(risk: ScopeRiskItem) =>
              onUpdateBrief((prev) => ({
                ...prev,
                scopeRisks: [risk, ...prev.scopeRisks],
              }))
            }
          />
        </div>
      )}

      {/* TAB 2: REQUIREMENTS INTELLIGENCE */}
      {activeTab === 'requirements' && (
        <div className="space-y-8">
          {/* Confirmed Requirements */}
          <section aria-label="Confirmed requirements">
            <SpatialCard tiltIntensity="none" className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
                    Confirmed Requirements
                  </h2>
                  <p className="mt-0.5 text-xs text-[#9A9E96]">
                    Explicitly requested capabilities backed by verbatim evidence quotes.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleApproveAllConfirmed}
                    className="rounded-lg border border-white/10 bg-[#12141A] px-3 py-1.5 text-xs font-medium text-[#F7F5EE] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-[#FF7135]/50 hover:text-[#FF7135] active:scale-[0.98] whitespace-nowrap"
                  >
                    Approve Pending
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddReq((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-3 py-1.5 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] hover:brightness-105 active:scale-[0.98] whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Requirement
                  </button>
                </div>
              </div>

            {showAddReq && (
              <form
                onSubmit={handleAddConfirmedReq}
                className="mt-4 space-y-3 rounded-lg border border-[#2B2F38] bg-[#0F1114] p-4"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <input
                    type="text"
                    value={newReqTitle}
                    onChange={(e) => setNewReqTitle(e.target.value)}
                    placeholder="Requirement title"
                    className="sm:col-span-2 rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                    required
                  />
                  <input
                    type="text"
                    value={newReqCategory}
                    onChange={(e) => setNewReqCategory(e.target.value)}
                    placeholder="Category"
                    className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  />
                  <select
                    value={newReqPriority}
                    onChange={(e) => setNewReqPriority(e.target.value as PriorityLevel)}
                    className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  >
                    <option value="Must-Have">Must-Have</option>
                    <option value="Should-Have">Should-Have</option>
                    <option value="Nice-to-Have">Nice-to-Have</option>
                  </select>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <select
                    aria-label="Requirement type"
                    value={newReqType}
                    onChange={(e) => setNewReqType(e.target.value as RequirementType)}
                    className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  >
                    {REQUIREMENT_TYPES.map((typeOption) => (
                      <option key={typeOption} value={typeOption}>
                        {typeOption}
                      </option>
                    ))}
                  </select>
                  {newReqType === 'Non-Functional' && (
                    <select
                      aria-label="NFR category"
                      value={newReqNfrCategory}
                      onChange={(e) => setNewReqNfrCategory(e.target.value as NfrCategory)}
                      className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                    >
                      {NFR_CATEGORIES.map((nfrOpt) => (
                        <option key={nfrOpt} value={nfrOpt}>
                          {nfrOpt}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <textarea
                  rows={2}
                  value={newReqDesc}
                  onChange={(e) => setNewReqDesc(e.target.value)}
                  placeholder="Detailed specification..."
                  className="w-full rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  required
                />
                <textarea
                  rows={2}
                  value={newReqCriteriaText}
                  onChange={(e) => setNewReqCriteriaText(e.target.value)}
                  placeholder="Acceptance criteria (one testable condition per line, optional)"
                  className="w-full rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddReq(false)}
                    className="rounded-lg px-3 py-1.5 text-xs text-[#9A9E96]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#FF7135] px-3.5 py-1.5 text-xs font-semibold text-[#080908]"
                  >
                    Add to Brief
                  </button>
                </div>
              </form>
            )}

            <div className="divide-y divide-[#22251F]">
              {filterByStatus(brief.confirmedRequirements).length === 0 ? (
                <p className="py-6 text-sm text-[#9A9E96]">
                  No confirmed requirements match the selected filter.
                </p>
              ) : (
                filterByStatus(brief.confirmedRequirements).map((req) => {
                  const key = `conf-${req.id}`;
                  const isEditing = editingItemKey === key;
                  const resolvedType = req.requirementType || inferRequirementType(req);
                  const resolvedNfr =
                    resolvedType === 'Non-Functional'
                      ? req.nfrCategory || inferNfrCategory(req)
                      : undefined;
                  return (
                    <div
                      key={req.id}
                      className={`py-4 transition-opacity ${
                        req.status === 'rejected' ? 'opacity-45' : 'opacity-100'
                      }`}
                    >
                      {isEditing ? (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              placeholder="Title"
                              className="sm:col-span-2 rounded-lg border border-[#FF7135]/60 bg-[#0F1114] px-3 py-1.5 text-sm text-[#F7F5EE] focus:outline-none"
                            />
                            <input
                              type="text"
                              value={editCategory}
                              onChange={(e) => setEditCategory(e.target.value)}
                              placeholder="Category"
                              className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                            />
                            <select
                              value={editPriority}
                              onChange={(e) => setEditPriority(e.target.value)}
                              className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                            >
                              <option value="Must-Have">Must-Have</option>
                              <option value="Should-Have">Should-Have</option>
                              <option value="Nice-to-Have">Nice-to-Have</option>
                            </select>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <select
                              aria-label="Edit requirement type"
                              value={editReqType}
                              onChange={(e) =>
                                setEditReqType(e.target.value as RequirementType)
                              }
                              className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                            >
                              {REQUIREMENT_TYPES.map((typeOption) => (
                                <option key={typeOption} value={typeOption}>
                                  {typeOption}
                                </option>
                              ))}
                            </select>
                            {editReqType === 'Non-Functional' && (
                              <select
                                aria-label="Edit NFR category"
                                value={editNfrCategory}
                                onChange={(e) =>
                                  setEditNfrCategory(e.target.value as NfrCategory)
                                }
                                className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                              >
                                {NFR_CATEGORIES.map((nfrOpt) => (
                                  <option key={nfrOpt} value={nfrOpt}>
                                    {nfrOpt}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                          <textarea
                            rows={2}
                            value={editBody}
                            onChange={(e) => setEditBody(e.target.value)}
                            placeholder="Description"
                            className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                          />
                          <textarea
                            rows={3}
                            value={editCriteriaText}
                            onChange={(e) => setEditCriteriaText(e.target.value)}
                            placeholder="Acceptance criteria (one per line)"
                            className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={editEvidence}
                            onChange={(e) => setEditEvidence(e.target.value)}
                            placeholder="Supporting evidence quote (leave blank to clear)"
                            className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs italic text-[#A3A9B5] focus:border-[#FF7135] focus:outline-none"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingItemKey(null)}
                              className="px-2.5 py-1 text-xs text-[#9A9E96]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const nextQuote = editEvidence.trim();
                                const prevQuote = req.evidenceQuote.trim();
                                const quoteChanged = nextQuote !== prevQuote;
                                const shouldReverify =
                                  (quoteChanged || !req.evidenceStatus) &&
                                  (quoteChanged ||
                                    req.evidenceStatus !== 'scope_change_derived');
                                const evidencePatch = shouldReverify
                                  ? evaluateEditedEvidence(nextQuote, project.rawInput, {
                                      kind: 'confirmed',
                                      previousSourceDocument: req.sourceDocument,
                                    })
                                  : { evidenceQuote: nextQuote };
                                const nextCriteria = normalizeOptionalCriteriaList(
                                  editCriteriaText.split('\n')
                                );
                                updateConfirmed(req.id, {
                                  title: editTitle.trim() || req.title,
                                  description: editBody.trim() || req.description,
                                  category: editCategory.trim() || req.category,
                                  priority:
                                    (editPriority as PriorityLevel) || req.priority,
                                  requirementType: editReqType,
                                  nfrCategory:
                                    editReqType === 'Non-Functional'
                                      ? editNfrCategory
                                      : undefined,
                                  acceptanceCriteria: nextCriteria,
                                  ...evidencePatch,
                                });
                                setEditingItemKey(null);
                              }}
                              className="rounded-md bg-[#FF7135] px-3 py-1 text-xs font-semibold text-[#080908]"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 flex-1">
                            <div className="mb-1.5">
                              <EvidenceBadges
                                reqCode={req.reqCode}
                                classification={req.classification || 'Explicit'}
                                evidenceStatus={req.evidenceStatus}
                                evidenceVerified={req.evidenceVerified}
                                interpretationConfidence={req.interpretationConfidence}
                                sourceDocument={req.sourceDocument}
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9A9E96]">
                              <span className="font-medium text-[#F7F5EE]">
                                {req.priority}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#FFBC7A]">{resolvedType}</span>
                              {resolvedNfr && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#D0FF69]">{resolvedNfr}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span>{req.category}</span>
                              <span aria-hidden="true">·</span>
                              {renderStatusText(req.status)}
                            </div>
                            <h3 className="mt-1 text-sm font-semibold text-[#F7F5EE]">
                              {req.title}
                            </h3>
                            <p className="mt-1 text-xs leading-relaxed text-[#B6BCC8]">
                              {req.description}
                            </p>
                            {req.acceptanceCriteria && req.acceptanceCriteria.length > 0 && (
                              <div className="mt-2 rounded-lg border border-white/[0.06] bg-[#0B0D10] px-3 py-2">
                                <p className="text-[11px] font-medium text-[#D0FF69]">
                                  Acceptance Criteria
                                </p>
                                <ul className="mt-1 space-y-1 text-xs text-[#C9C5BC]">
                                  {req.acceptanceCriteria.map((criterion, idx) => (
                                    <li key={idx} className="leading-relaxed">
                                      — {criterion}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#9A9E96]">
                              {req.evidenceQuote ? (
                                <>
                                  <span className="italic">
                                    Evidence: &ldquo;{req.evidenceQuote}&rdquo;
                                  </span>
                                  {req.evidenceStatus !== 'scope_change_derived' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        inspectEvidenceQuote(
                                          req.evidenceQuote,
                                          req.evidenceStatus,
                                          req.sourceDocument
                                        )
                                      }
                                      className="text-[11px] font-medium text-[#FF7135] hover:underline"
                                    >
                                      {req.evidenceVerified === false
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
                              onClick={() => {
                                setEditingItemKey(key);
                                setEditTitle(req.title);
                                setEditBody(req.description);
                                setEditCategory(req.category);
                                setEditEvidence(req.evidenceQuote);
                                setEditPriority(req.priority);
                                setEditReqType(resolvedType);
                                setEditNfrCategory(resolvedNfr || 'General');
                                setEditCriteriaText(
                                  (req.acceptanceCriteria || []).join('\n')
                                );
                              }}
                              title="Edit requirement"
                              className="rounded-md p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-[#F7F5EE]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateConfirmed(req.id, {
                                  status:
                                    req.status === 'approved' ? 'pending' : 'approved',
                                })
                              }
                              title="Approve requirement"
                              className={`rounded-md p-1.5 ${
                                req.status === 'approved'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-emerald-400'
                              }`}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateConfirmed(req.id, {
                                  status:
                                    req.status === 'rejected' ? 'pending' : 'rejected',
                                })
                              }
                              title={
                                req.status === 'rejected'
                                  ? 'Restore requirement'
                                  : 'Reject requirement'
                              }
                              className={`rounded-md p-1.5 ${
                                req.status === 'rejected'
                                  ? 'bg-[#191B16] text-[#F7F5EE]'
                                  : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-[#E07A5F]'
                              }`}
                            >
                              {req.status === 'rejected' ? (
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
          </section>

          {/* Ambiguous Requirements */}
          <section aria-label="Ambiguous requirements">
            <SpatialCard tiltIntensity="none" className="p-6">
              <div className="border-b border-white/[0.06] pb-4">
                <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
                  Ambiguous Requirements
                </h2>
                <p className="mt-0.5 text-xs text-[#9A9E96]">
                  Vague or unquantified statements flagged for client sign-off. Approve to
                  lock in the suggested interpretation (provisional criteria remain
                  unconfirmed until client sign-off).
                </p>
              </div>

            <div className="divide-y divide-[#22251F]">
              {filterByStatus(brief.ambiguousRequirements).length === 0 ? (
                <p className="py-6 text-sm text-[#9A9E96]">
                  No ambiguous requirements match the selected filter.
                </p>
              ) : (
                filterByStatus(brief.ambiguousRequirements).map((amb) => {
                  const key = `amb-${amb.id}`;
                  const isEditing = editingItemKey === key;
                  const resolvedType = amb.requirementType || inferRequirementType(amb);
                  const resolvedNfr =
                    resolvedType === 'Non-Functional'
                      ? amb.nfrCategory || inferNfrCategory(amb)
                      : undefined;
                  return (
                    <div
                      key={amb.id}
                      className={`py-4 transition-opacity ${
                        amb.status === 'rejected' ? 'opacity-45' : 'opacity-100'
                      }`}
                    >
                      {isEditing ? (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              placeholder="Title"
                              className="sm:col-span-2 rounded-lg border border-[#FF7135]/60 bg-[#0F1114] px-3 py-1.5 text-sm text-[#F7F5EE] focus:outline-none"
                            />
                            <select
                              aria-label="Edit ambiguous requirement type"
                              value={editReqType}
                              onChange={(e) =>
                                setEditReqType(e.target.value as RequirementType)
                              }
                              className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                            >
                              {REQUIREMENT_TYPES.map((typeOption) => (
                                <option key={typeOption} value={typeOption}>
                                  {typeOption}
                                </option>
                              ))}
                            </select>
                          </div>
                          {editReqType === 'Non-Functional' && (
                            <select
                              aria-label="Edit ambiguous NFR category"
                              value={editNfrCategory}
                              onChange={(e) =>
                                setEditNfrCategory(e.target.value as NfrCategory)
                              }
                              className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                            >
                              {NFR_CATEGORIES.map((nfrOpt) => (
                                <option key={nfrOpt} value={nfrOpt}>
                                  {nfrOpt}
                                </option>
                              ))}
                            </select>
                          )}
                          <textarea
                            rows={2}
                            value={editBody}
                            onChange={(e) => setEditBody(e.target.value)}
                            placeholder="Why it's ambiguous"
                            className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                          />
                          <textarea
                            rows={2}
                            value={editSecondary}
                            onChange={(e) => setEditSecondary(e.target.value)}
                            placeholder="Suggested interpretation"
                            className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                          />
                          <textarea
                            rows={3}
                            value={editCriteriaText}
                            onChange={(e) => setEditCriteriaText(e.target.value)}
                            placeholder="Provisional suggested acceptance criteria (one per line, pending client confirmation)"
                            className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={editEvidence}
                            onChange={(e) => setEditEvidence(e.target.value)}
                            placeholder="Supporting evidence quote (leave blank to clear)"
                            className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs italic text-[#A3A9B5] focus:border-[#FF7135] focus:outline-none"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingItemKey(null)}
                              className="px-2.5 py-1 text-xs text-[#9A9E96]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const nextQuote = editEvidence.trim();
                                const prevQuote = amb.evidenceQuote.trim();
                                const evidencePatch =
                                  nextQuote !== prevQuote || !amb.evidenceStatus
                                    ? evaluateEditedEvidence(nextQuote, project.rawInput, {
                                        kind: 'ambiguous',
                                        previousSourceDocument: amb.sourceDocument,
                                      })
                                    : { evidenceQuote: nextQuote };
                                const nextSuggestedCriteria = normalizeOptionalCriteriaList(
                                  editCriteriaText.split('\n')
                                );
                                updateAmbiguous(amb.id, {
                                  title: editTitle.trim() || amb.title,
                                  ambiguityReason: editBody.trim() || amb.ambiguityReason,
                                  suggestedInterpretation:
                                    editSecondary.trim() || amb.suggestedInterpretation,
                                  requirementType: editReqType,
                                  nfrCategory:
                                    editReqType === 'Non-Functional'
                                      ? editNfrCategory
                                      : undefined,
                                  suggestedAcceptanceCriteria: nextSuggestedCriteria,
                                  ...evidencePatch,
                                });
                                setEditingItemKey(null);
                              }}
                              className="rounded-md bg-[#FF7135] px-3 py-1 text-xs font-semibold text-[#080908]"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 flex-1">
                            <div className="mb-1.5">
                              <EvidenceBadges
                                reqCode={amb.reqCode}
                                classification={amb.classification || 'Inferred'}
                                evidenceStatus={amb.evidenceStatus}
                                evidenceVerified={amb.evidenceVerified}
                                interpretationConfidence={amb.interpretationConfidence}
                                sourceDocument={amb.sourceDocument}
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9A9E96]">
                              <span className="text-[#FF963D]">Ambiguity Flagged</span>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#FFBC7A]">{resolvedType}</span>
                              {resolvedNfr && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#D0FF69]">{resolvedNfr}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              {renderStatusText(amb.status)}
                            </div>
                            <h3 className="mt-1 text-sm font-semibold text-[#F7F5EE]">
                              {amb.title}
                            </h3>
                            <p className="mt-1 text-xs leading-relaxed text-[#B6BCC8]">
                              <span className="font-medium text-[#F7F5EE]">Why unclear: </span>
                              {amb.ambiguityReason}
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-[#FF7135]">
                              <span className="font-medium">Suggested baseline: </span>
                              {amb.suggestedInterpretation}
                            </p>
                            {amb.suggestedAcceptanceCriteria &&
                              amb.suggestedAcceptanceCriteria.length > 0 && (
                                <div className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2">
                                  <p className="text-[11px] font-medium text-amber-200">
                                    Provisional Suggested Acceptance Criteria (Pending Client Confirmation)
                                  </p>
                                  <ul className="mt-1 space-y-1 text-xs text-[#C9C5BC]">
                                    {amb.suggestedAcceptanceCriteria.map((criterion, idx) => (
                                      <li key={idx} className="leading-relaxed">
                                        — {criterion}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#9A9E96]">
                              {amb.evidenceQuote ? (
                                <>
                                  <span className="italic">
                                    Evidence: &ldquo;{amb.evidenceQuote}&rdquo;
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      inspectEvidenceQuote(
                                        amb.evidenceQuote,
                                        amb.evidenceStatus,
                                        amb.sourceDocument
                                      )
                                    }
                                    className="text-[11px] font-medium text-[#FF7135] hover:underline"
                                  >
                                    {amb.evidenceVerified ? 'Verify in source' : 'Check source'}
                                  </button>
                                </>
                              ) : (
                                <span>No evidence quote provided — human review required.</span>
                              )}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingItemKey(key);
                                setEditTitle(amb.title);
                                setEditBody(amb.ambiguityReason);
                                setEditSecondary(amb.suggestedInterpretation);
                                setEditEvidence(amb.evidenceQuote);
                                setEditReqType(resolvedType);
                                setEditNfrCategory(resolvedNfr || 'General');
                                setEditCriteriaText(
                                  (amb.suggestedAcceptanceCriteria || []).join('\n')
                                );
                              }}
                              title="Edit ambiguity"
                              className="rounded-md p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-[#F7F5EE]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateAmbiguous(amb.id, {
                                  status:
                                    amb.status === 'approved' ? 'pending' : 'approved',
                                })
                              }
                              title="Approve suggested baseline"
                              className={`rounded-md p-1.5 ${
                                amb.status === 'approved'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-emerald-400'
                              }`}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateAmbiguous(amb.id, {
                                  status:
                                    amb.status === 'rejected' ? 'pending' : 'rejected',
                                })
                              }
                              title={
                                amb.status === 'rejected' ? 'Restore item' : 'Reject item'
                              }
                              className={`rounded-md p-1.5 ${
                                amb.status === 'rejected'
                                  ? 'bg-[#191B16] text-[#F7F5EE]'
                                  : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-[#E07A5F]'
                              }`}
                            >
                              {amb.status === 'rejected' ? (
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
          </section>

          {/* Missing Technical Requirements */}
          <section aria-label="Missing technical requirements">
            <SpatialCard tiltIntensity="none" className="p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
                    Missing Technical Requirements &amp; Gaps
                  </h2>
                  <p className="mt-0.5 text-xs text-[#9A9E96]">
                    Essential technical, security, and operational specifications omitted from
                    the client request.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddMissing((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#12141A] px-3 py-1.5 text-xs font-medium text-[#F7F5EE] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-[#FF7135]/50 hover:text-[#FF7135] active:scale-[0.98] whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Gap
                </button>
              </div>

            {showAddMissing && (
              <form
                onSubmit={handleAddMissingReq}
                className="mt-4 space-y-3 rounded-lg border border-[#2B2F38] bg-[#0F1114] p-4"
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <input
                    type="text"
                    value={newMissTitle}
                    onChange={(e) => setNewMissTitle(e.target.value)}
                    placeholder="Missing requirement title"
                    className="sm:col-span-2 rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                    required
                  />
                  <input
                    type="text"
                    value={newMissCategory}
                    onChange={(e) => setNewMissCategory(e.target.value)}
                    placeholder="Category"
                    className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  />
                  <select
                    value={newMissImpact}
                    onChange={(e) => setNewMissImpact(e.target.value as ImpactLevel)}
                    className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  >
                    <option value="High">High Impact</option>
                    <option value="Medium">Medium Impact</option>
                    <option value="Low">Low Impact</option>
                  </select>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <select
                    aria-label="Missing requirement type"
                    value={newMissType}
                    onChange={(e) => setNewMissType(e.target.value as RequirementType)}
                    className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  >
                    {REQUIREMENT_TYPES.map((typeOption) => (
                      <option key={typeOption} value={typeOption}>
                        {typeOption}
                      </option>
                    ))}
                  </select>
                  {newMissType === 'Non-Functional' && (
                    <select
                      aria-label="Missing requirement NFR category"
                      value={newMissNfrCategory}
                      onChange={(e) => setNewMissNfrCategory(e.target.value as NfrCategory)}
                      className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                    >
                      {NFR_CATEGORIES.map((nfrOpt) => (
                        <option key={nfrOpt} value={nfrOpt}>
                          {nfrOpt}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <textarea
                  rows={2}
                  value={newMissDesc}
                  onChange={(e) => setNewMissDesc(e.target.value)}
                  placeholder="What specification is missing..."
                  className="w-full rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  required
                />
                <input
                  type="text"
                  value={newMissRationale}
                  onChange={(e) => setNewMissRationale(e.target.value)}
                  placeholder="Why it matters (rationale)"
                  className="w-full rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddMissing(false)}
                    className="rounded-lg px-3 py-1.5 text-xs text-[#9A9E96]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#FF7135] px-3.5 py-1.5 text-xs font-semibold text-[#080908]"
                  >
                    Save Gap
                  </button>
                </div>
              </form>
            )}

            <div className="divide-y divide-[#22251F]">
              {filterByStatus(brief.missingRequirements).length === 0 ? (
                <p className="py-6 text-sm text-[#9A9E96]">
                  No missing requirements match the selected filter.
                </p>
              ) : (
                filterByStatus(brief.missingRequirements).map((miss) => {
                  const key = `miss-${miss.id}`;
                  const isEditing = editingItemKey === key;
                  const resolvedType = miss.requirementType || inferRequirementType(miss);
                  const resolvedNfr =
                    resolvedType === 'Non-Functional'
                      ? miss.nfrCategory || inferNfrCategory(miss)
                      : undefined;
                  return (
                    <div
                      key={miss.id}
                      className={`py-4 transition-opacity ${
                        miss.status === 'rejected' ? 'opacity-45' : 'opacity-100'
                      }`}
                    >
                      {isEditing ? (
                        <div className="space-y-2.5">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              className="sm:col-span-2 rounded-lg border border-[#FF7135]/60 bg-[#0F1114] px-3 py-1.5 text-sm text-[#F7F5EE] focus:outline-none"
                            />
                            <input
                              type="text"
                              value={editCategory}
                              onChange={(e) => setEditCategory(e.target.value)}
                              placeholder="Category"
                              className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                            />
                            <select
                              value={editPriority}
                              onChange={(e) => setEditPriority(e.target.value)}
                              className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                            >
                              <option value="High">High Impact</option>
                              <option value="Medium">Medium Impact</option>
                              <option value="Low">Low Impact</option>
                            </select>
                          </div>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <select
                              aria-label="Edit missing requirement type"
                              value={editReqType}
                              onChange={(e) =>
                                setEditReqType(e.target.value as RequirementType)
                              }
                              className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                            >
                              {REQUIREMENT_TYPES.map((typeOption) => (
                                <option key={typeOption} value={typeOption}>
                                  {typeOption}
                                </option>
                              ))}
                            </select>
                            {editReqType === 'Non-Functional' && (
                              <select
                                aria-label="Edit missing NFR category"
                                value={editNfrCategory}
                                onChange={(e) =>
                                  setEditNfrCategory(e.target.value as NfrCategory)
                                }
                                className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                              >
                                {NFR_CATEGORIES.map((nfrOpt) => (
                                  <option key={nfrOpt} value={nfrOpt}>
                                    {nfrOpt}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>
                          <textarea
                            rows={2}
                            value={editBody}
                            onChange={(e) => setEditBody(e.target.value)}
                            placeholder="Description"
                            className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={editSecondary}
                            onChange={(e) => setEditSecondary(e.target.value)}
                            placeholder="Rationale"
                            className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#A3A9B5] focus:border-[#FF7135] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={editEvidence}
                            onChange={(e) => setEditEvidence(e.target.value)}
                            placeholder="Supporting evidence quote (optional, leave blank to clear)"
                            className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs italic text-[#A3A9B5] focus:border-[#FF7135] focus:outline-none"
                          />
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingItemKey(null)}
                              className="px-2.5 py-1 text-xs text-[#9A9E96]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const nextQuote = editEvidence.trim();
                                const prevQuote = (miss.evidenceQuote || '').trim();
                                let evidencePatch: Partial<MissingRequirement> = {};
                                if (!nextQuote) {
                                  evidencePatch = {
                                    evidenceQuote: undefined,
                                    evidenceVerified: undefined,
                                    evidenceStatus: undefined,
                                    sourceDocument: undefined,
                                    interpretationConfidence: 'Medium',
                                  };
                                } else if (nextQuote !== prevQuote || !miss.evidenceStatus) {
                                  const evaluated = evaluateEditedEvidence(
                                    nextQuote,
                                    project.rawInput,
                                    {
                                      kind: 'missing',
                                      previousSourceDocument: miss.sourceDocument,
                                    }
                                  );
                                  evidencePatch = {
                                    evidenceQuote: evaluated.evidenceQuote,
                                    evidenceVerified: evaluated.evidenceVerified,
                                    evidenceStatus: evaluated.evidenceStatus,
                                    interpretationConfidence:
                                      evaluated.interpretationConfidence,
                                    sourceDocument: evaluated.sourceDocument,
                                  };
                                }
                                updateMissing(miss.id, {
                                  title: editTitle.trim() || miss.title,
                                  description: editBody.trim() || miss.description,
                                  rationale: editSecondary.trim() || miss.rationale,
                                  category: editCategory.trim() || miss.category,
                                  impact: (editPriority as ImpactLevel) || miss.impact,
                                  requirementType: editReqType,
                                  nfrCategory:
                                    editReqType === 'Non-Functional'
                                      ? editNfrCategory
                                      : undefined,
                                  ...evidencePatch,
                                });
                                setEditingItemKey(null);
                              }}
                              className="rounded-md bg-[#FF7135] px-3 py-1 text-xs font-semibold text-[#080908]"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 flex-1">
                            <div className="mb-1.5">
                              <EvidenceBadges
                                reqCode={miss.reqCode}
                                classification={miss.classification || 'Missing'}
                                evidenceStatus={miss.evidenceStatus}
                                evidenceVerified={miss.evidenceVerified}
                                interpretationConfidence={miss.interpretationConfidence}
                                sourceDocument={miss.sourceDocument}
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9A9E96]">
                              <span
                                className={
                                  miss.impact === 'High'
                                    ? 'font-medium text-[#E07A5F]'
                                    : 'text-[#FF7135]'
                                }
                              >
                                {miss.impact} Impact
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="text-[#FFBC7A]">{resolvedType}</span>
                              {resolvedNfr && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#D0FF69]">{resolvedNfr}</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span>{miss.category}</span>
                              <span aria-hidden="true">·</span>
                              {renderStatusText(miss.status)}
                            </div>
                            <h3 className="mt-1 text-sm font-semibold text-[#F7F5EE]">
                              {miss.title}
                            </h3>
                            <p className="mt-1 text-xs leading-relaxed text-[#B6BCC8]">
                              {miss.description}
                            </p>
                            <p className="mt-1 text-xs text-[#9A9E96]">
                              Rationale: {miss.rationale}
                            </p>
                            {miss.evidenceQuote && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#9A9E96]">
                                <span className="italic">
                                  Original quote: &ldquo;{miss.evidenceQuote}&rdquo;
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    inspectEvidenceQuote(
                                      miss.evidenceQuote!,
                                      miss.evidenceStatus || 'unverified_needs_review',
                                      miss.sourceDocument
                                    )
                                  }
                                  className="text-[11px] font-medium text-[#FF7135] hover:underline"
                                >
                                  {miss.evidenceVerified ? 'Verify in source' : 'Check source'}
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingItemKey(key);
                                setEditTitle(miss.title);
                                setEditBody(miss.description);
                                setEditSecondary(miss.rationale);
                                setEditCategory(miss.category);
                                setEditPriority(miss.impact);
                                setEditEvidence(miss.evidenceQuote || '');
                                setEditReqType(resolvedType);
                                setEditNfrCategory(resolvedNfr || 'General');
                              }}
                              title="Edit missing requirement"
                              className="rounded-md p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-[#F7F5EE]"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateMissing(miss.id, {
                                  status:
                                    miss.status === 'approved' ? 'pending' : 'approved',
                                })
                              }
                              title="Include in brief"
                              className={`rounded-md p-1.5 ${
                                miss.status === 'approved'
                                  ? 'bg-emerald-500/15 text-emerald-400'
                                  : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-emerald-400'
                              }`}
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateMissing(miss.id, {
                                  status:
                                    miss.status === 'rejected' ? 'pending' : 'rejected',
                                })
                              }
                              title={
                                miss.status === 'rejected' ? 'Restore item' : 'Exclude item'
                              }
                              className={`rounded-md p-1.5 ${
                                miss.status === 'rejected'
                                  ? 'bg-[#191B16] text-[#F7F5EE]'
                                  : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-[#E07A5F]'
                              }`}
                            >
                              {miss.status === 'rejected' ? (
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
          </section>
        </div>
      )}

      {/* TAB 3: ASSUMPTIONS & CONSTRAINTS */}
      {activeTab === 'assumptions' && (
        <AssumptionsConstraintsPanel
          brief={brief}
          rawInput={project.rawInput}
          cloudAssumptionsEnabled={isFirestoreAssumptionsConstraintsEnabled()}
          onUpdateAssumptions={(updater) =>
            onUpdateBrief((prev) =>
              sanitizeBriefRelationships({
                ...prev,
                assumptions: updater(prev.assumptions || []),
              })
            )
          }
          onUpdateConstraints={(updater) =>
            onUpdateBrief((prev) => ({
              ...prev,
              constraints: updater(prev.constraints || []),
            }))
          }
          onInspectEvidence={inspectEvidenceQuote}
        />
      )}

      {/* CONFLICTS TAB */}
      {activeTab === 'conflicts' && (
        <ConflictsPanel
          rawInput={project.rawInput}
          brief={brief}
          onUpdateConflict={(conflictId, patch: Partial<BriefConflict>) =>
            onUpdateBrief((prev) => ({
              ...prev,
              conflicts: (prev.conflicts || []).map((c) =>
                c.id === conflictId ? { ...c, ...patch } : c
              ),
            }))
          }
          onReplaceConflicts={(conflicts) =>
            onUpdateBrief((prev) => ({ ...prev, conflicts }))
          }
          onRequestClarification={(conflict) =>
            onUpdateBrief((prev) => {
              const alreadyAdded = prev.prioritisedQuestions.some(
                (q) => q.question.toLowerCase() === conflict.suggestedQuestion.toLowerCase()
              );
              const nextQuestions = alreadyAdded
                ? prev.prioritisedQuestions
                : [
                    {
                      id: `q-conflict-${Date.now()}`,
                      question: conflict.suggestedQuestion,
                      priority:
                        conflict.severity === 'Critical' || conflict.severity === 'High'
                          ? ('P0' as const)
                          : ('P1' as const),
                      targetStakeholder: 'Product Owner',
                      context: `Conflict clarification: ${conflict.title}`,
                      relatedRequirementIds: conflict.relatedRequirementIds,
                      status: 'approved' as const,
                    },
                    ...prev.prioritisedQuestions,
                  ];
              return {
                ...prev,
                prioritisedQuestions: nextQuestions,
                conflicts: (prev.conflicts || []).map((c) =>
                  c.id === conflict.id
                    ? { ...c, resolutionStatus: 'clarification_requested' }
                    : c
                ),
              };
            })
          }
          onInspectEvidence={inspectEvidenceQuote}
        />
      )}

      {/* TAB 3: PRIORITISED CLIENT QUESTIONS */}
      {activeTab === 'questions' && (
        <section aria-label="Prioritised client questions">
          <SpatialCard tiltIntensity="none" className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
                  Prioritised Client Questions
                </h2>
                <p className="mt-0.5 text-xs text-[#9A9E96]">
                  Discovery agenda ranked by scoping impact. Record client responses directly
                  under each question to raise live readiness.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddQuestion((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-3 py-1.5 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] hover:brightness-105 active:scale-[0.98] whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Question
              </button>
            </div>

          {showAddQuestion && (
            <form
              onSubmit={handleAddQuestion}
              className="mt-4 space-y-3 rounded-lg border border-[#2B2F38] bg-[#0F1114] p-4"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <input
                  type="text"
                  value={newQText}
                  onChange={(e) => setNewQText(e.target.value)}
                  placeholder="Question to ask client..."
                  className="sm:col-span-2 rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  required
                />
                <input
                  type="text"
                  value={newQStakeholder}
                  onChange={(e) => setNewQStakeholder(e.target.value)}
                  placeholder="Stakeholder"
                  className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                />
                <select
                  value={newQPriority}
                  onChange={(e) => setNewQPriority(e.target.value as QuestionPriority)}
                  className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                >
                  <option value="P0">P0 — Blocking</option>
                  <option value="P1">P1 — High</option>
                  <option value="P2">P2 — Medium</option>
                </select>
              </div>
              <input
                type="text"
                value={newQContext}
                onChange={(e) => setNewQContext(e.target.value)}
                placeholder="Why this question matters for architecture or timeline"
                className="w-full rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddQuestion(false)}
                  className="px-3 py-1.5 text-xs text-[#9A9E96]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#FF7135] px-3.5 py-1.5 text-xs font-semibold text-[#080908]"
                >
                  Add Question
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-[#22251F]">
            {filterByStatus(brief.prioritisedQuestions).length === 0 ? (
              <p className="py-6 text-sm text-[#9A9E96]">
                No client questions match the selected filter.
              </p>
            ) : (
              filterByStatus(brief.prioritisedQuestions).map((q) => {
                const key = `q-${q.id}`;
                const isEditing = editingItemKey === key;
                const isAnswering = answeringQuestionId === q.id;
                return (
                  <div
                    key={q.id}
                    className={`py-4 transition-opacity ${
                      q.status === 'rejected' ? 'opacity-45' : 'opacity-100'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            placeholder="Question"
                            className="sm:col-span-2 rounded-lg border border-[#FF7135]/60 bg-[#0F1114] px-3 py-1.5 text-sm text-[#F7F5EE] focus:outline-none"
                          />
                          <input
                            type="text"
                            value={editCategory}
                            onChange={(e) => setEditCategory(e.target.value)}
                            placeholder="Stakeholder"
                            className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                          />
                          <select
                            value={editPriority}
                            onChange={(e) => setEditPriority(e.target.value)}
                            className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                          >
                            <option value="P0">P0</option>
                            <option value="P1">P1</option>
                            <option value="P2">P2</option>
                          </select>
                        </div>
                        <input
                          type="text"
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          placeholder="Context"
                          className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                        />
                        <textarea
                          rows={2}
                          value={editSecondary}
                          onChange={(e) => setEditSecondary(e.target.value)}
                          placeholder="Recorded client answer or notes..."
                          className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#FF7135] focus:border-[#FF7135] focus:outline-none"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingItemKey(null)}
                            className="px-2.5 py-1 text-xs text-[#9A9E96]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              updateQuestion(q.id, {
                                question: editTitle.trim() || q.question,
                                targetStakeholder:
                                  editCategory.trim() || q.targetStakeholder,
                                context: editBody.trim() || q.context,
                                priority: (editPriority as QuestionPriority) || q.priority,
                                answerNotes: editSecondary.trim() || undefined,
                              });
                              setEditingItemKey(null);
                            }}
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
                            <span
                              className={`font-mono font-semibold ${
                                q.priority === 'P0'
                                  ? 'text-[#E07A5F]'
                                  : q.priority === 'P1'
                                    ? 'text-[#FF7135]'
                                    : 'text-[#9A9E96]'
                              }`}
                            >
                              {q.priority}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Ask {q.targetStakeholder}</span>
                            <span aria-hidden="true">·</span>
                            {renderStatusText(q.status)}
                          </div>
                          <h3 className="mt-1 text-sm font-medium text-[#F7F5EE]">
                            {q.question}
                          </h3>
                          <p className="mt-1 text-xs text-[#9A9E96]">{q.context}</p>

                          {isAnswering ? (
                            <div className="mt-3 space-y-2 rounded-lg border border-[#2B2F38] bg-[#0F1114] p-3">
                              <textarea
                                rows={2}
                                value={draftAnswerNote}
                                onChange={(e) => setDraftAnswerNote(e.target.value)}
                                placeholder="Paste or type the client's response..."
                                className="w-full rounded-md border border-[#22251F] bg-[#131519] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setAnsweringQuestionId(null)}
                                  className="px-2.5 py-1 text-xs text-[#9A9E96] hover:text-[#F7F5EE]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    updateQuestion(q.id, {
                                      answerNotes: draftAnswerNote.trim() || undefined,
                                      status:
                                        draftAnswerNote.trim() && q.status === 'pending'
                                          ? 'approved'
                                          : q.status,
                                    });
                                    setAnsweringQuestionId(null);
                                  }}
                                  className="rounded-md bg-[#FF7135] px-3 py-1 text-xs font-semibold text-[#080908]"
                                >
                                  Save Response
                                </button>
                              </div>
                            </div>
                          ) : (
                            q.answerNotes && (
                              <div className="mt-2 space-y-1.5 rounded-md border border-[#262B35] bg-[#0F1114] px-3 py-2 text-xs">
                                <p className="text-[#FF7135]">
                                  Client response: {q.answerNotes}
                                </p>
                                {questionImpactNote[q.id] && (
                                  <p className="text-[11px] text-emerald-300">
                                    {questionImpactNote[q.id]}
                                  </p>
                                )}
                              </div>
                            )
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {q.answerNotes && q.answerNotes.trim().length >= 2 && (
                            <button
                              type="button"
                              disabled={reevaluatingQId === q.id}
                              onClick={async () => {
                                setReevaluatingQId(q.id);
                                try {
                                  const authHeaders = await getFirebaseAuthHeaders();
                                  const res = await fetch('/api/questions/reevaluate', {
                                    method: 'POST',
                                    headers: {
                                      'Content-Type': 'application/json',
                                      ...authHeaders,
                                    },
                                    body: JSON.stringify({
                                      brief,
                                      questionId: q.id,
                                      answerText: q.answerNotes,
                                    }),
                                  });
                                  const body = await res.json().catch(() => null);
                                  if (res.ok && body?.evaluation) {
                                    const ev = body.evaluation as {
                                      relatedRequirementIds: string[];
                                      impactSummary: string;
                                      ambiguityUpdates: {
                                        ambiguityId: string;
                                        clarificationNote: string;
                                      }[];
                                      riskUpdates: {
                                        riskId: string;
                                        updatedMitigationNote: string;
                                      }[];
                                      resolvedConflictIds: string[];
                                    };
                                    onUpdateBrief((prev) => ({
                                      ...prev,
                                      prioritisedQuestions: prev.prioritisedQuestions.map(
                                        (pq) =>
                                          pq.id === q.id
                                            ? {
                                                ...pq,
                                                relatedRequirementIds: Array.from(
                                                  new Set([
                                                    ...(pq.relatedRequirementIds || []),
                                                    ...ev.relatedRequirementIds,
                                                  ])
                                                ),
                                              }
                                            : pq
                                      ),
                                      ambiguousRequirements:
                                        prev.ambiguousRequirements.map((amb) => {
                                          const upd = ev.ambiguityUpdates.find(
                                            (u) => u.ambiguityId === amb.id
                                          );
                                          return upd
                                            ? {
                                                ...amb,
                                                suggestedInterpretation: `${amb.suggestedInterpretation} [Clarified: ${upd.clarificationNote}]`,
                                              }
                                            : amb;
                                        }),
                                      scopeRisks: prev.scopeRisks.map((rk) => {
                                        const upd = ev.riskUpdates.find(
                                          (u) => u.riskId === rk.id
                                        );
                                        return upd
                                          ? {
                                              ...rk,
                                              mitigation: `${rk.mitigation} [Updated: ${upd.updatedMitigationNote}]`,
                                            }
                                          : rk;
                                      }),
                                      conflicts: (prev.conflicts || []).map((cf) =>
                                        ev.resolvedConflictIds.includes(cf.id)
                                          ? {
                                              ...cf,
                                              resolutionStatus: 'resolved',
                                              resolutionNotes: `Clarified via answer to question "${q.question.slice(0, 60)}"`,
                                            }
                                          : cf
                                      ),
                                    }));
                                    setQuestionImpactNote((prev) => ({
                                      ...prev,
                                      [q.id]: ev.impactSummary,
                                    }));
                                  }
                                } finally {
                                  setReevaluatingQId(null);
                                }
                              }}
                              title="Link answer to related requirements, ambiguities, and risks"
                              className="inline-flex items-center gap-1 rounded-md border border-[#FF7135]/35 bg-[#161B26] px-2 py-1 text-[11px] font-medium text-[#FF7135] hover:border-[#FF7135] disabled:opacity-50 whitespace-nowrap"
                            >
                              {reevaluatingQId === q.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Sparkles className="h-3 w-3" />
                              )}
                              Re-evaluate
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setAnsweringQuestionId(q.id);
                              setDraftAnswerNote(q.answerNotes || '');
                            }}
                            title="Add or update client response"
                            className="inline-flex items-center gap-1 rounded-md border border-[#272B34] bg-[#181B20] px-2.5 py-1 text-[11px] font-medium text-[#F7F5EE] hover:border-[#FF7135]/50 hover:text-[#FF7135] whitespace-nowrap"
                          >
                            <MessageSquarePlus className="h-3 w-3" />
                            {q.answerNotes ? 'Edit Response' : 'Add Response'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingItemKey(key);
                              setEditTitle(q.question);
                              setEditCategory(q.targetStakeholder);
                              setEditBody(q.context);
                              setEditSecondary(q.answerNotes || '');
                              setEditPriority(q.priority);
                            }}
                            title="Edit question"
                            className="rounded-md p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-[#F7F5EE]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateQuestion(q.id, {
                                status: q.status === 'approved' ? 'pending' : 'approved',
                              })
                            }
                            title="Approve for client agenda"
                            className={`rounded-md p-1.5 ${
                              q.status === 'approved'
                                ? 'bg-emerald-500/15 text-emerald-400'
                                : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-emerald-400'
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              updateQuestion(q.id, {
                                status: q.status === 'rejected' ? 'pending' : 'rejected',
                              })
                            }
                            title={
                              q.status === 'rejected'
                                ? 'Restore question'
                                : 'Dismiss question'
                            }
                            className={`rounded-md p-1.5 ${
                              q.status === 'rejected'
                                ? 'bg-[#191B16] text-[#F7F5EE]'
                                : 'text-[#9A9E96] hover:bg-[#191B16] hover:text-[#E07A5F]'
                            }`}
                          >
                            {q.status === 'rejected' ? (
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
        </section>
      )}

      {/* SCOPE CHANGE IMPACT TAB */}
      {activeTab === 'change-impact' && (
        <ChangeImpactPanel
          brief={brief}
          onAddProposal={(proposal: ScopeChangeProposal) =>
            onUpdateBrief((prev) => ({
              ...prev,
              changeProposals: [proposal, ...(prev.changeProposals || [])],
            }))
          }
          onAcceptProposal={(proposal) =>
            onUpdateBrief((prev) => {
              const addedReqs: ConfirmedRequirement[] = proposal.newRequirements.map(
                (nr, idx) => {
                  const requirementType = inferRequirementType(nr);
                  const nfrCategory =
                    requirementType === 'Non-Functional'
                      ? inferNfrCategory(nr)
                      : undefined;
                  return {
                    id: `req-chg-${Date.now()}-${idx}`,
                    reqCode: getNextReqCode(prev, idx),
                    title: nr.title,
                    description: nr.description,
                    category: nr.category,
                    requirementType,
                    ...(nfrCategory ? { nfrCategory } : {}),
                    priority: nr.priority,
                    evidenceQuote: `Scope change proposal (${proposal.id}): ${proposal.proposedChange.slice(0, 180)}`,
                    evidenceVerified: false,
                    evidenceStatus: 'scope_change_derived',
                    classification: 'Explicit',
                    interpretationConfidence: 'Medium',
                    status: 'approved',
                  };
                }
              );
              const addedRisks: ScopeRiskItem[] = proposal.riskChanges.map((rc, idx) => ({
                id: `risk-chg-${Date.now()}-${idx}`,
                title: rc.title,
                dimension: rc.dimension,
                severity: rc.severity,
                likelihood: 'Medium',
                mitigation: rc.mitigation,
                evidenceQuote: `Scope change proposal (${proposal.id}): ${proposal.proposedChange.slice(0, 140)}`,
                evidenceVerified: false,
                evidenceStatus: 'scope_change_derived',
                status: 'pending',
              }));
              return {
                ...prev,
                confirmedRequirements: [...addedReqs, ...prev.confirmedRequirements],
                scopeRisks: [...addedRisks, ...prev.scopeRisks],
                changeProposals: (prev.changeProposals || []).map((p) =>
                  p.id === proposal.id ? { ...p, status: 'accepted' } : p
                ),
              };
            })
          }
          onRejectProposal={(proposalId) =>
            onUpdateBrief((prev) => ({
              ...prev,
              changeProposals: (prev.changeProposals || []).map((p) =>
                p.id === proposalId ? { ...p, status: 'rejected' } : p
              ),
            }))
          }
          onRequestClarification={(proposal) =>
            onUpdateBrief((prev) => {
              const addedQuestions: ClientQuestion[] = proposal.clarificationQuestions.map(
                (cq, idx) => ({
                  id: `q-chg-${Date.now()}-${idx}`,
                  question: cq.question,
                  priority: cq.priority,
                  targetStakeholder: cq.targetStakeholder,
                  context: `Scope Change (${proposal.proposedChange.slice(0, 80)}): ${cq.context}`,
                  status: 'approved',
                })
              );
              return {
                ...prev,
                prioritisedQuestions: [...addedQuestions, ...prev.prioritisedQuestions],
                changeProposals: (prev.changeProposals || []).map((p) =>
                  p.id === proposal.id
                    ? { ...p, status: 'clarification_requested' }
                    : p
                ),
              };
            })
          }
        />
      )}

      {/* TAB: REQUIREMENT TRACEABILITY MATRIX */}
      {activeTab === 'traceability' && (
        <TraceabilityPanel
          brief={brief}
          onInspectEvidence={inspectEvidenceQuote}
          onNavigateTab={(tab) => setActiveTab(tab)}
        />
      )}

      {/* TAB: DEPENDENCIES GRAPH */}
      {activeTab === 'dependencies' && (
        <DependenciesPanel
          brief={brief}
          onAddDependency={(dep) =>
            onUpdateBrief((prev) => ({
              ...prev,
              dependencies: [...(prev.dependencies || []), dep],
            }))
          }
          onRemoveDependency={(depId) =>
            onUpdateBrief((prev) => ({
              ...prev,
              dependencies: (prev.dependencies || []).filter((d) => d.id !== depId),
            }))
          }
          onReplaceDependencies={(deps) =>
            onUpdateBrief((prev) => ({
              ...prev,
              dependencies: deps,
            }))
          }
        />
      )}

      {/* TAB: QA TEST CASES */}
      {activeTab === 'test-cases' && (
        <TestCasesPanel
          brief={brief}
          onReplaceTestCases={(nextCases) =>
            onUpdateBrief((prev) => ({
              ...prev,
              testCases: nextCases,
            }))
          }
          onUpdateTestCase={(id, patch) =>
            onUpdateBrief((prev) => ({
              ...prev,
              testCases: (prev.testCases || []).map((tc) =>
                tc.id === id ? { ...tc, ...patch } : tc
              ),
            }))
          }
          onRemoveTestCase={(id) =>
            onUpdateBrief((prev) => ({
              ...prev,
              testCases: (prev.testCases || []).filter((tc) => tc.id !== id),
            }))
          }
        />
      )}

      {/* TAB: FUNCTIONAL DELIVERABLES CHECKLIST */}
      {activeTab === 'deliverables' && (
        <section aria-label="Functional deliverables checklist">
          <SpatialCard tiltIntensity="none" className="p-6">
            <div className="flex flex-col gap-4 border-b border-white/[0.06] pb-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
                  Functional Deliverables Checklist
                </h2>
                <p className="mt-0.5 text-xs text-[#9A9E96]">
                  Track shippable milestones and acceptance criteria from scoping through
                  launch.
                </p>
              </div>

              <div className="flex items-center gap-4">
                <div className="w-40">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#9A9E96]">Completion</span>
                    <span className="font-mono font-semibold tabular-nums text-[#FF7135]">
                      {deliverablesStats.pct}%
                    </span>
                  </div>
                  <div className="surface-well mt-1.5 h-2 w-full overflow-hidden rounded-full">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#FF963D] to-[#E5C98E] transition-all duration-300"
                      style={{ width: `${deliverablesStats.pct}%` }}
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAddDeliverable((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-3 py-1.5 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] hover:brightness-105 active:scale-[0.98] whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Deliverable
                </button>
              </div>
            </div>

          {showAddDeliverable && (
            <form
              onSubmit={handleAddDeliverable}
              className="mt-4 space-y-3 rounded-lg border border-[#2B2F38] bg-[#0F1114] p-4"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <input
                  type="text"
                  value={newDelTitle}
                  onChange={(e) => setNewDelTitle(e.target.value)}
                  placeholder="Deliverable title"
                  className="sm:col-span-2 rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                  required
                />
                <select
                  value={newDelPhase}
                  onChange={(e) => setNewDelPhase(e.target.value as DeliverablePhase)}
                  className="rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                >
                  <option value="Phase 1: Foundation">Phase 1: Foundation</option>
                  <option value="Phase 2: Core Build">Phase 2: Core Build</option>
                  <option value="Phase 3: Launch">Phase 3: Launch</option>
                </select>
              </div>
              <input
                type="text"
                value={newDelDesc}
                onChange={(e) => setNewDelDesc(e.target.value)}
                placeholder="Deliverable description"
                className="w-full rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                required
              />
              <input
                type="text"
                value={newDelCriteria}
                onChange={(e) => setNewDelCriteria(e.target.value)}
                placeholder="Acceptance criteria (optional)"
                className="w-full rounded-lg border border-[#22251F] bg-[#131519] px-3 py-2 text-sm text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddDeliverable(false)}
                  className="px-3 py-1.5 text-xs text-[#9A9E96]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#FF7135] px-3.5 py-1.5 text-xs font-semibold text-[#080908]"
                >
                  Add Deliverable
                </button>
              </div>
            </form>
          )}

          <div className="divide-y divide-[#22251F]">
            {brief.functionalDeliverables.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#9A9E96]">
                No deliverables listed yet. Add your first deliverable above.
              </p>
            ) : (
              brief.functionalDeliverables.map((del) => {
                const key = `del-${del.id}`;
                const isEditing = editingItemKey === key;
                return (
                  <div key={del.id} className="py-4">
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <input
                            type="text"
                            value={editTitle}
                            onChange={(e) => setEditTitle(e.target.value)}
                            className="sm:col-span-2 rounded-lg border border-[#FF7135]/60 bg-[#0F1114] px-3 py-1.5 text-sm text-[#F7F5EE] focus:outline-none"
                          />
                          <select
                            value={editPriority}
                            onChange={(e) => setEditPriority(e.target.value)}
                            className="rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:outline-none"
                          >
                            <option value="Phase 1: Foundation">Phase 1: Foundation</option>
                            <option value="Phase 2: Core Build">Phase 2: Core Build</option>
                            <option value="Phase 3: Launch">Phase 3: Launch</option>
                          </select>
                        </div>
                        <input
                          type="text"
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          placeholder="Description"
                          className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                        />
                        <input
                          type="text"
                          value={editSecondary}
                          onChange={(e) => setEditSecondary(e.target.value)}
                          placeholder="Acceptance criteria"
                          className="w-full rounded-lg border border-[#22251F] bg-[#0F1114] px-3 py-1.5 text-xs text-[#F7F5EE] focus:border-[#FF7135] focus:outline-none"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingItemKey(null)}
                            className="px-2.5 py-1 text-xs text-[#9A9E96]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              updateDeliverable(del.id, {
                                title: editTitle.trim() || del.title,
                                description: editBody.trim() || del.description,
                                acceptanceCriteria:
                                  editSecondary.trim() || del.acceptanceCriteria,
                                phase: (editPriority as DeliverablePhase) || del.phase,
                              });
                              setEditingItemKey(null);
                            }}
                            className="rounded-md bg-[#FF7135] px-3 py-1 text-xs font-semibold text-[#080908]"
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start gap-3.5">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={del.completed}
                          aria-label={`Mark ${del.title} as ${
                            del.completed ? 'incomplete' : 'completed'
                          }`}
                          onClick={() =>
                            updateDeliverable(del.id, { completed: !del.completed })
                          }
                          className="mt-0.5 shrink-0 text-[#FF7135] transition-colors hover:text-[#FF7135]"
                        >
                          {del.completed ? (
                            <CheckSquare className="h-5 w-5" />
                          ) : (
                            <Square className="h-5 w-5 text-[#5D6472]" />
                          )}
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#9A9E96]">
                            <span className="text-[#FF7135]">{del.phase}</span>
                            <span aria-hidden="true">·</span>
                            <span>{del.completed ? 'Completed' : 'Open'}</span>
                          </div>
                          <h3
                            className={`mt-1 text-sm font-medium ${
                              del.completed
                                ? 'text-[#9A9E96] line-through'
                                : 'text-[#F7F5EE]'
                            }`}
                          >
                            {del.title}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-[#A3A9B5]">
                            {del.description}
                          </p>
                          <p className="mt-1 text-xs text-[#7D8492]">
                            Acceptance Criteria: {del.acceptanceCriteria}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingItemKey(key);
                              setEditTitle(del.title);
                              setEditBody(del.description);
                              setEditSecondary(del.acceptanceCriteria);
                              setEditPriority(del.phase);
                            }}
                            title="Edit deliverable"
                            className="rounded-md p-1.5 text-[#9A9E96] hover:bg-[#191B16] hover:text-[#F7F5EE]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteDeliverable(del.id)}
                            title="Remove deliverable"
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
      )}

      {showPortalModal && (
        <ClientPortalModal
          projectId={project.id}
          brief={brief}
          onClose={() => setShowPortalModal(false)}
          onApplySubmission={(submission) =>
            onUpdateBrief((prev) => {
              const reqMap = new Map(
                submission.requirementDecisions.map((d) => [d.id, d])
              );
              const qMap = new Map(
                submission.questionAnswers
                  .filter((a) => a.answer.trim().length > 0)
                  .map((a) => [a.id, a.answer.trim()])
              );
              const chgMap = new Map(
                submission.changeDecisions.map((c) => [c.id, c])
              );

              return {
                ...prev,
                confirmedRequirements: prev.confirmedRequirements.map((req) => {
                  const dec = reqMap.get(req.id);
                  if (!dec) return req;
                  if (dec.decision === 'approved') {
                    return { ...req, status: 'approved' };
                  }
                  if (dec.decision === 'rejected') {
                    return { ...req, status: 'rejected' };
                  }
                  return { ...req, status: 'pending' };
                }),
                prioritisedQuestions: prev.prioritisedQuestions.map((q) => {
                  const ans = qMap.get(q.id);
                  if (!ans) return q;
                  return {
                    ...q,
                    status: 'approved',
                    answerNotes: `[Client Portal · ${submission.reviewerName}] ${ans}`,
                  };
                }),
                changeProposals: (prev.changeProposals || []).map((cp) => {
                  const dec = chgMap.get(cp.id);
                  if (!dec) return cp;
                  return {
                    ...cp,
                    status:
                      dec.decision === 'approved'
                        ? 'accepted'
                        : dec.decision === 'rejected'
                          ? 'rejected'
                          : 'clarification_requested',
                    decisionNotes: dec.comment || cp.decisionNotes,
                  };
                }),
              };
            })
          }
        />
      )}
    </div>
  );
}
