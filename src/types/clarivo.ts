export type ReviewStatus = 'pending' | 'approved' | 'rejected';

export type PriorityLevel = 'Must-Have' | 'Should-Have' | 'Nice-to-Have';

export type ImpactLevel = 'High' | 'Medium' | 'Low';

export type ChangeImpactSeverity = 'Low' | 'Medium' | 'High' | 'Critical';

export type QuestionPriority = 'P0' | 'P1' | 'P2';

export type DeliverablePhase =
  | 'Phase 1: Foundation'
  | 'Phase 2: Core Build'
  | 'Phase 3: Launch';

export type RequirementClassification = 'Explicit' | 'Inferred' | 'Missing';

export type RequirementType = 'Functional' | 'Non-Functional' | 'Constraint';

export type NfrCategory =
  | 'Security'
  | 'Performance'
  | 'Scalability'
  | 'Availability'
  | 'Compliance'
  | 'Compatibility'
  | 'Accessibility'
  | 'Observability'
  | 'Data'
  | 'General';

export type ConstraintCategory =
  | 'Technical'
  | 'Security'
  | 'Compliance'
  | 'Timeline'
  | 'Budget'
  | 'Operational'
  | 'Integration'
  | 'General';

export type ConfidenceTier = 'High' | 'Medium' | 'Low';

export type EvidenceVerificationStatus =
  | 'verified_verbatim'
  | 'paraphrase_matched'
  | 'scope_change_derived'
  | 'unverified_needs_review';

export type ConflictResolutionStatus =
  | 'unresolved'
  | 'genuine_conflict'
  | 'not_a_conflict'
  | 'clarification_requested'
  | 'resolved';

export type ChangeProposalStatus =
  | 'pending'
  | 'accepted'
  | 'rejected'
  | 'clarification_requested';

export interface ConfirmedRequirement {
  id: string;
  reqCode?: string;
  title: string;
  description: string;
  category: string;
  requirementType?: RequirementType;
  nfrCategory?: NfrCategory;
  acceptanceCriteria?: string[];
  priority: PriorityLevel;
  evidenceQuote: string;
  evidenceVerified?: boolean;
  evidenceStatus?: EvidenceVerificationStatus;
  interpretationConfidence?: ConfidenceTier;
  classification?: RequirementClassification;
  sourceDocument?: string;
  status: ReviewStatus;
}

export interface AmbiguousRequirement {
  id: string;
  reqCode?: string;
  title: string;
  description: string;
  requirementType?: RequirementType;
  nfrCategory?: NfrCategory;
  acceptanceCriteria?: string[];
  suggestedAcceptanceCriteria?: string[];
  ambiguityReason: string;
  suggestedInterpretation: string;
  evidenceQuote: string;
  evidenceVerified?: boolean;
  evidenceStatus?: EvidenceVerificationStatus;
  interpretationConfidence?: ConfidenceTier;
  classification?: RequirementClassification;
  sourceDocument?: string;
  status: ReviewStatus;
}

export interface MissingRequirement {
  id: string;
  reqCode?: string;
  title: string;
  description: string;
  rationale: string;
  impact: ImpactLevel;
  category: string;
  requirementType?: RequirementType;
  nfrCategory?: NfrCategory;
  acceptanceCriteria?: string[];
  classification?: RequirementClassification;
  interpretationConfidence?: ConfidenceTier;
  evidenceQuote?: string;
  evidenceVerified?: boolean;
  evidenceStatus?: EvidenceVerificationStatus;
  sourceDocument?: string;
  demotedFromConfirmed?: boolean;
  originalPriority?: PriorityLevel;
  status: ReviewStatus;
}

export interface ClientQuestion {
  id: string;
  question: string;
  priority: QuestionPriority;
  targetStakeholder: string;
  context: string;
  relatedRequirementIds?: string[];
  status: ReviewStatus;
  answerNotes?: string;
}

export interface FunctionalDeliverable {
  id: string;
  title: string;
  description: string;
  acceptanceCriteria: string;
  phase: DeliverablePhase;
  relatedRequirementIds?: string[];
  completed: boolean;
}

export interface ScopeRiskDimension {
  axis: string;
  score: number;
  summary: string;
}

export interface ScopeRiskItem {
  id: string;
  title: string;
  dimension: string;
  severity: ImpactLevel;
  likelihood: ImpactLevel;
  mitigation: string;
  evidenceQuote: string;
  evidenceVerified?: boolean;
  evidenceStatus?: EvidenceVerificationStatus;
  sourceDocument?: string;
  relatedRequirementIds?: string[];
  status: ReviewStatus;
}

export interface BriefConflict {
  id: string;
  title: string;
  statementA: string;
  quoteA: string;
  quoteAVerified?: boolean;
  statementB: string;
  quoteB: string;
  quoteBVerified?: boolean;
  explanation: string;
  severity: ChangeImpactSeverity;
  coexistencePossible: boolean;
  relatedRequirementIds: string[];
  suggestedQuestion: string;
  resolutionStatus: ConflictResolutionStatus;
  resolutionNotes?: string;
}

export interface ScopeChangeProposal {
  id: string;
  createdAt: string;
  targetRequirementId?: string;
  originalScopeSummary: string;
  proposedChange: string;
  impactSeverity: ChangeImpactSeverity;
  impactSummary: string;
  impactedRequirementDetails: {
    id: string;
    title: string;
    impactReason: string;
  }[];
  newRequirements: {
    title: string;
    description: string;
    category: string;
    priority: PriorityLevel;
  }[];
  affectedDependencies: string[];
  riskChanges: {
    title: string;
    dimension: string;
    severity: ImpactLevel;
    mitigation: string;
  }[];
  deliverablesAffected: {
    deliverableId?: string;
    title: string;
    modificationNeeded: string;
  }[];
  timelineAndComplexityImpact: string;
  clarificationQuestions: {
    question: string;
    priority: QuestionPriority;
    targetStakeholder: string;
    context: string;
  }[];
  recommendedActions: string[];
  status: ChangeProposalStatus;
  decisionNotes?: string;
}

export type DependencyRelationType =
  | 'requires'
  | 'blocks'
  | 'conflicts_with'
  | 'relates_to';

export interface RequirementDependency {
  id: string;
  sourceId: string;
  targetId: string;
  targetLabel?: string;
  relationType: DependencyRelationType;
  reason: string;
}

export interface GeneratedTestCase {
  id: string;
  testCaseCode: string;
  relatedReqId: string;
  relatedReqCode?: string;
  title: string;
  preconditions: string;
  acceptanceCriteria: string[];
  steps: string[];
  expectedResult: string;
  priority: PriorityLevel;
  status: ReviewStatus;
  aiGenerated: true;
  executionStatus: 'not_executed';
}

export interface SourceDocumentMeta {
  id: string;
  name: string;
  format: string;
  charCount: number;
  uploadedAt: string;
}

export interface ProjectSuggestion {
  id: string;
  title: string;
  rationale: string;
  category: 'clarification' | 'architecture' | 'risk' | 'qa';
  priority: ImpactLevel;
  status: 'open' | 'done' | 'dismissed';
}

export interface BriefAssumption {
  id: string;
  statement: string;
  basis: string;
  riskIfWrong: string;
  relatedRequirementIds?: string[];
  status: ReviewStatus;
}

export interface BriefConstraint {
  id: string;
  category: ConstraintCategory | (string & {});
  statement: string;
  impact: string;
  evidenceQuote?: string;
  sourceDocument?: string;
}

export interface ReadinessBreakdown {
  clarity: number;
  completeness: number;
  feasibility: number;
  alignment: number;
}

export interface AnalysisBrief {
  projectTitle: string;
  clientName: string;
  executiveSummary: string;
  projectObjectives: string[];
  targetUsers: string[];
  inScope: string[];
  outOfScope: string[];
  readinessIndex: number;
  readinessVerdict: string;
  readinessRationale: string;
  readinessBreakdown: ReadinessBreakdown;
  confirmedRequirements: ConfirmedRequirement[];
  ambiguousRequirements: AmbiguousRequirement[];
  missingRequirements: MissingRequirement[];
  prioritisedQuestions: ClientQuestion[];
  functionalDeliverables: FunctionalDeliverable[];
  riskRadar: ScopeRiskDimension[];
  scopeRisks: ScopeRiskItem[];
  conflicts?: BriefConflict[];
  changeProposals?: ScopeChangeProposal[];
  dependencies?: RequirementDependency[];
  testCases?: GeneratedTestCase[];
  documents?: SourceDocumentMeta[];
  suggestions?: ProjectSuggestion[];
  assumptions?: BriefAssumption[];
  constraints?: BriefConstraint[];
}

export interface ClarivoProject {
  id: string;
  rawInput: string;
  createdAt: string;
  updatedAt: string;
  brief: AnalysisBrief;
}
