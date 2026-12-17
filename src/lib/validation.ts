import { z } from 'zod';
import type { AnalysisBrief, ClarivoProject } from '../types/clarivo.ts';

const clampScore = (val: number) => Math.max(0, Math.min(100, Math.round(val)));

export const ReviewStatusSchema = z
  .enum(['pending', 'approved', 'rejected'])
  .default('pending');

export const PriorityLevelSchema = z
  .enum(['Must-Have', 'Should-Have', 'Nice-to-Have'])
  .default('Should-Have');

export const ImpactLevelSchema = z
  .enum(['High', 'Medium', 'Low'])
  .default('Medium');

export const ChangeImpactSeveritySchema = z
  .enum(['Low', 'Medium', 'High', 'Critical'])
  .default('Medium');

export const QuestionPrioritySchema = z
  .enum(['P0', 'P1', 'P2'])
  .default('P1');

export const DeliverablePhaseSchema = z
  .enum(['Phase 1: Foundation', 'Phase 2: Core Build', 'Phase 3: Launch'])
  .default('Phase 2: Core Build');

export const RequirementClassificationSchema = z
  .enum(['Explicit', 'Inferred', 'Missing']);

export const RequirementTypeSchema = z.enum([
  'Functional',
  'Non-Functional',
  'Constraint',
]);

export const NfrCategorySchema = z.enum([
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
]);

export const ConfidenceTierSchema = z.enum(['High', 'Medium', 'Low']);

export const EvidenceVerificationStatusSchema = z.enum([
  'verified_verbatim',
  'paraphrase_matched',
  'scope_change_derived',
  'unverified_needs_review',
]);

export const ConflictResolutionStatusSchema = z
  .enum([
    'unresolved',
    'genuine_conflict',
    'not_a_conflict',
    'clarification_requested',
    'resolved',
  ])
  .default('unresolved');

export const ChangeProposalStatusSchema = z
  .enum(['pending', 'accepted', 'rejected', 'clarification_requested'])
  .default('pending');

export const ConfirmedRequirementSchema = z.object({
  id: z.string().min(1),
  reqCode: z.string().optional(),
  title: z.string().min(1),
  description: z.string().min(1),
  category: z.string().min(1),
  requirementType: RequirementTypeSchema.optional(),
  nfrCategory: NfrCategorySchema.optional(),
  acceptanceCriteria: z.array(z.string()).optional(),
  priority: PriorityLevelSchema,
  evidenceQuote: z.string().default(''),
  evidenceVerified: z.boolean().optional(),
  evidenceStatus: EvidenceVerificationStatusSchema.optional(),
  interpretationConfidence: ConfidenceTierSchema.optional(),
  classification: RequirementClassificationSchema.optional(),
  sourceDocument: z.string().optional(),
  status: ReviewStatusSchema,
});

export const AmbiguousRequirementSchema = z.object({
  id: z.string().min(1),
  reqCode: z.string().optional(),
  title: z.string().min(1),
  description: z.string().min(1),
  requirementType: RequirementTypeSchema.optional(),
  nfrCategory: NfrCategorySchema.optional(),
  acceptanceCriteria: z.array(z.string()).optional(),
  suggestedAcceptanceCriteria: z.array(z.string()).optional(),
  ambiguityReason: z.string().min(1),
  suggestedInterpretation: z.string().min(1),
  evidenceQuote: z.string().default(''),
  evidenceVerified: z.boolean().optional(),
  evidenceStatus: EvidenceVerificationStatusSchema.optional(),
  interpretationConfidence: ConfidenceTierSchema.optional(),
  classification: RequirementClassificationSchema.optional(),
  sourceDocument: z.string().optional(),
  status: ReviewStatusSchema,
});

export const MissingRequirementSchema = z.object({
  id: z.string().min(1),
  reqCode: z.string().optional(),
  title: z.string().min(1),
  description: z.string().min(1),
  rationale: z.string().min(1),
  impact: ImpactLevelSchema,
  category: z.string().min(1),
  requirementType: RequirementTypeSchema.optional(),
  nfrCategory: NfrCategorySchema.optional(),
  acceptanceCriteria: z.array(z.string()).optional(),
  classification: RequirementClassificationSchema.optional(),
  interpretationConfidence: ConfidenceTierSchema.optional(),
  evidenceQuote: z.string().optional(),
  evidenceVerified: z.boolean().optional(),
  evidenceStatus: EvidenceVerificationStatusSchema.optional(),
  sourceDocument: z.string().optional(),
  demotedFromConfirmed: z.boolean().optional(),
  originalPriority: PriorityLevelSchema.optional(),
  status: ReviewStatusSchema,
});

export const ClientQuestionSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  priority: QuestionPrioritySchema,
  targetStakeholder: z.string().min(1),
  context: z.string().min(1),
  relatedRequirementIds: z.array(z.string()).optional(),
  status: ReviewStatusSchema,
  answerNotes: z.string().optional(),
});

export const FunctionalDeliverableSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  acceptanceCriteria: z.string().min(1),
  phase: DeliverablePhaseSchema,
  relatedRequirementIds: z.array(z.string()).optional(),
  completed: z.boolean().default(false),
});

export const ScopeRiskDimensionSchema = z.object({
  axis: z.string().min(1),
  score: z.number().transform(clampScore),
  summary: z.string().min(1),
});

export const ScopeRiskItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  dimension: z.string().min(1),
  severity: ImpactLevelSchema,
  likelihood: ImpactLevelSchema,
  mitigation: z.string().min(1),
  evidenceQuote: z.string().default(''),
  evidenceVerified: z.boolean().optional(),
  evidenceStatus: EvidenceVerificationStatusSchema.optional(),
  sourceDocument: z.string().optional(),
  relatedRequirementIds: z.array(z.string()).optional(),
  status: ReviewStatusSchema,
});

export const BriefConflictSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  statementA: z.string().min(1),
  quoteA: z.string().min(1),
  quoteAVerified: z.boolean().optional(),
  statementB: z.string().min(1),
  quoteB: z.string().min(1),
  quoteBVerified: z.boolean().optional(),
  explanation: z.string().min(1),
  severity: ChangeImpactSeveritySchema,
  coexistencePossible: z.boolean().default(false),
  relatedRequirementIds: z.array(z.string()).default([]),
  suggestedQuestion: z.string().min(1),
  resolutionStatus: ConflictResolutionStatusSchema,
  resolutionNotes: z.string().optional(),
});

export const ScopeChangeProposalSchema = z.object({
  id: z.string().min(1),
  createdAt: z.string().min(1),
  targetRequirementId: z.string().optional(),
  originalScopeSummary: z.string().min(1),
  proposedChange: z.string().min(1),
  impactSeverity: ChangeImpactSeveritySchema,
  impactSummary: z.string().min(1),
  impactedRequirementDetails: z
    .array(
      z.object({
        id: z.string().min(1),
        title: z.string().min(1),
        impactReason: z.string().min(1),
      })
    )
    .default([]),
  newRequirements: z
    .array(
      z.object({
        title: z.string().min(1),
        description: z.string().min(1),
        category: z.string().min(1),
        priority: PriorityLevelSchema,
      })
    )
    .default([]),
  affectedDependencies: z.array(z.string()).default([]),
  riskChanges: z
    .array(
      z.object({
        title: z.string().min(1),
        dimension: z.string().min(1),
        severity: ImpactLevelSchema,
        mitigation: z.string().min(1),
      })
    )
    .default([]),
  deliverablesAffected: z
    .array(
      z.object({
        deliverableId: z.string().optional(),
        title: z.string().min(1),
        modificationNeeded: z.string().min(1),
      })
    )
    .default([]),
  timelineAndComplexityImpact: z.string().min(1),
  clarificationQuestions: z
    .array(
      z.object({
        question: z.string().min(1),
        priority: QuestionPrioritySchema,
        targetStakeholder: z.string().min(1),
        context: z.string().min(1),
      })
    )
    .default([]),
  recommendedActions: z.array(z.string()).default([]),
  status: ChangeProposalStatusSchema,
  decisionNotes: z.string().optional(),
});

export const DependencyRelationTypeSchema = z
  .enum(['requires', 'blocks', 'conflicts_with', 'relates_to'])
  .default('requires');

export const RequirementDependencySchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  targetId: z.string().min(1),
  targetLabel: z.string().optional(),
  relationType: DependencyRelationTypeSchema,
  reason: z.string().min(1),
});

export const GeneratedTestCaseSchema = z.object({
  id: z.string().min(1),
  testCaseCode: z.string().min(1),
  relatedReqId: z.string().min(1),
  relatedReqCode: z.string().optional(),
  title: z.string().min(1),
  preconditions: z.string().min(1),
  acceptanceCriteria: z.array(z.string().min(1)).default([]),
  steps: z.array(z.string().min(1)).min(1),
  expectedResult: z.string().min(1),
  priority: PriorityLevelSchema,
  status: ReviewStatusSchema,
  aiGenerated: z.literal(true).default(true),
  executionStatus: z.literal('not_executed').default('not_executed'),
});

export const SourceDocumentMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  format: z.string().min(1),
  charCount: z.number().int().nonnegative(),
  uploadedAt: z.string().min(1),
});

export const ProjectSuggestionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  rationale: z.string().min(1),
  category: z.enum(['clarification', 'architecture', 'risk', 'qa']).default('clarification'),
  priority: ImpactLevelSchema,
  status: z.enum(['open', 'done', 'dismissed']).default('open'),
});

export const BriefAssumptionSchema = z.object({
  id: z.string().min(1),
  statement: z.string().min(1),
  basis: z.string().min(1),
  riskIfWrong: z.string().min(1),
  relatedRequirementIds: z.array(z.string()).optional().default([]),
  status: ReviewStatusSchema,
});

export const BriefConstraintSchema = z.object({
  id: z.string().min(1),
  category: z.string().min(1),
  statement: z.string().min(1),
  impact: z.string().min(1),
  evidenceQuote: z.string().optional(),
  sourceDocument: z.string().optional(),
});

export const ReadinessBreakdownSchema = z.object({
  clarity: z.number().transform(clampScore),
  completeness: z.number().transform(clampScore),
  feasibility: z.number().transform(clampScore),
  alignment: z.number().transform(clampScore),
});

export const AnalysisBriefSchema = z.object({
  projectTitle: z.string().min(1),
  clientName: z.string().min(1),
  executiveSummary: z.string().min(1),
  projectObjectives: z.array(z.string().min(1)).default([]),
  targetUsers: z.array(z.string().min(1)).min(1),
  inScope: z.array(z.string().min(1)).min(1),
  outOfScope: z.array(z.string().min(1)),
  readinessIndex: z.number().transform(clampScore),
  readinessVerdict: z.string().min(1),
  readinessRationale: z.string().min(1),
  readinessBreakdown: ReadinessBreakdownSchema,
  confirmedRequirements: z.array(ConfirmedRequirementSchema),
  ambiguousRequirements: z.array(AmbiguousRequirementSchema),
  missingRequirements: z.array(MissingRequirementSchema),
  prioritisedQuestions: z.array(ClientQuestionSchema),
  functionalDeliverables: z.array(FunctionalDeliverableSchema).min(1),
  riskRadar: z.array(ScopeRiskDimensionSchema).min(4).max(8),
  scopeRisks: z.array(ScopeRiskItemSchema),
  conflicts: z.array(BriefConflictSchema).optional().default([]),
  changeProposals: z.array(ScopeChangeProposalSchema).optional().default([]),
  dependencies: z.array(RequirementDependencySchema).optional().default([]),
  testCases: z.array(GeneratedTestCaseSchema).optional().default([]),
  documents: z.array(SourceDocumentMetaSchema).optional().default([]),
  suggestions: z.array(ProjectSuggestionSchema).optional().default([]),
  assumptions: z.array(BriefAssumptionSchema).optional().default([]),
  constraints: z.array(BriefConstraintSchema).optional().default([]),
});

export const ClarivoProjectSchema = z.object({
  id: z.string().min(1),
  rawInput: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  brief: AnalysisBriefSchema,
});

export function validateAnalysisBrief(raw: unknown):
  | {
      success: true;
      data: AnalysisBrief;
    }
  | {
      success: false;
      error: string;
    } {
  const parsed = AnalysisBriefSchema.safeParse(raw);
  if (!parsed.success) {
    const issueSummary = parsed.error.issues
      .slice(0, 4)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    return {
      success: false,
      error: `AI response failed structural validation (${issueSummary})`,
    };
  }
  return { success: true, data: parsed.data as AnalysisBrief };
}

export function validateStoredProjects(raw: unknown): ClarivoProject[] {
  if (!Array.isArray(raw)) return [];
  const valid: ClarivoProject[] = [];
  for (const item of raw) {
    const parsed = ClarivoProjectSchema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data as ClarivoProject);
    }
  }
  return valid;
}
