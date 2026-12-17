import assert from 'node:assert/strict';
import test from 'node:test';
import {
  executeAnalyzePipeline,
  type GeminiGenerateParams,
} from '../server/app.ts';
import {
  groundBriefEvidence,
  groundConflictsEvidence,
  recoverRiskAndConflictRequirementLinks,
  sanitizeBriefRelationships,
} from '../src/lib/evidence.ts';
import { validateAnalysisBrief } from '../src/lib/validation.ts';
import type { AnalysisBrief } from '../src/types/clarivo.ts';

const MULTI_SENTENCE_SOURCE = [
  '=== SOURCE DOCUMENT: discovery-notes.txt ===',
  'Patients should be able to register using their phone number or email. All clinical records must be encrypted at rest using AES-256 and audited. Weekly CSV reconciliation exports must run for finance.',
  'The portal should feel fast and modern for every clinic staff member.',
  'Cross-vendor governance workshops may impact initial release coordination.',
  '=== SOURCE DOCUMENT: architecture-addendum.txt ===',
  'Admin users can download encrypted patient summaries as raw unredacted CSV files.',
  'Compliance rules require all downloaded data files to mask patient identifiers.',
].join('\n\n');

function buildBaseBrief(overrides: Partial<AnalysisBrief> = {}): AnalysisBrief {
  return {
    projectTitle: 'CareFlow Portal',
    clientName: 'Northstar Health',
    executiveSummary: 'Clinical intake and reporting portal.',
    projectObjectives: ['Enable registration and encrypted clinical storage'],
    targetUsers: ['Patients', 'Clinic Staff', 'Finance'],
    inScope: ['Registration', 'Encrypted Storage', 'CSV Export'],
    outOfScope: ['Native mobile apps'],
    readinessIndex: 75,
    readinessVerdict: 'Needs Clarification',
    readinessRationale: 'Core requirements defined; performance targets ambiguous.',
    readinessBreakdown: { clarity: 75, completeness: 72, feasibility: 76, alignment: 74 },
    confirmedRequirements: [
      {
        id: 'req-1',
        title: 'Patient Registration',
        description: 'Allow patients to register with phone number or email.',
        category: 'Auth',
        requirementType: 'Functional',
        acceptanceCriteria: ['Patients register with email or phone.'],
        priority: 'Must-Have',
        evidenceQuote:
          'Patients should be able to register using their phone number or email.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'req-2',
        title: 'AES-256 Record Encryption',
        description: 'Encrypt clinical records at rest using AES-256 and audit access.',
        category: 'Security',
        requirementType: 'Non-Functional',
        nfrCategory: 'Security',
        acceptanceCriteria: ['Clinical records use AES-256 encryption at rest.'],
        priority: 'Must-Have',
        evidenceQuote:
          'All clinical records must be encrypted at rest using AES-256 and audited.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'req-3',
        title: 'Weekly CSV Reconciliation Export',
        description: 'Run weekly CSV exports for finance reconciliation.',
        category: 'Reporting',
        requirementType: 'Functional',
        acceptanceCriteria: ['Weekly finance CSV export completes.'],
        priority: 'Should-Have',
        evidenceQuote: 'Weekly CSV reconciliation exports must run for finance.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'req-4',
        title: 'Admin CSV Download',
        description: 'Admins download patient summaries as raw unredacted CSV files.',
        category: 'Reporting',
        requirementType: 'Functional',
        acceptanceCriteria: ['Admins can download CSV summaries.'],
        priority: 'Should-Have',
        evidenceQuote:
          'Admin users can download encrypted patient summaries as raw unredacted CSV files.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
    ],
    ambiguousRequirements: [
      {
        id: 'amb-1',
        title: 'Fast & Modern Staff UX',
        description: 'Portal speed and modern UI lack numeric SLAs.',
        requirementType: 'Non-Functional',
        nfrCategory: 'Performance',
        ambiguityReason: 'Fast and modern are subjective.',
        suggestedInterpretation: 'Define p95 page load target.',
        evidenceQuote:
          'The portal should feel fast and modern for every clinic staff member.',
        classification: 'Inferred',
        interpretationConfidence: 'Medium',
        status: 'pending',
      },
    ],
    missingRequirements: [
      {
        id: 'miss-grounded',
        title: 'Identifier Masking Policy',
        description: 'Masking algorithm for patient identifiers is unspecified.',
        rationale: 'Compliance rule stated without masking implementation details.',
        impact: 'High',
        category: 'Compliance',
        requirementType: 'Non-Functional',
        nfrCategory: 'Compliance',
        evidenceQuote:
          'Compliance rules require all downloaded data files to mask patient identifiers.',
        status: 'pending',
      },
      {
        id: 'miss-ungrounded',
        title: 'Disaster Recovery RTO/RPO',
        description: 'Recovery objectives not specified in source text.',
        rationale: 'Missing production SLA.',
        impact: 'High',
        category: 'Availability',
        requirementType: 'Non-Functional',
        nfrCategory: 'Availability',
        evidenceQuote: 'System must fail over across regions within 30 seconds.',
        status: 'pending',
      },
    ],
    prioritisedQuestions: [],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Core Portal MVP',
        description: 'Onboarding and encrypted storage.',
        acceptanceCriteria: 'Core flows work.',
        phase: 'Phase 1: Foundation',
        relatedRequirementIds: ['req-1', 'req-2'],
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Ambiguity Exposure', score: 55, summary: 'Performance metrics open.' },
      { axis: 'Scope Creep', score: 45, summary: 'Moderate scope.' },
      { axis: 'Technical Complexity', score: 50, summary: 'Encryption & CSV exports.' },
      { axis: 'Timeline Pressure', score: 60, summary: 'Vendor coordination needed.' },
      { axis: 'Integration Risk', score: 40, summary: 'Low integration load.' },
      { axis: 'Security & Compliance', score: 70, summary: 'Masking vs raw export.' },
    ],
    scopeRisks: [],
    conflicts: [],
    ...overrides,
  };
}

test('Valid quote-backed relationships link confirmed, ambiguous, and grounded missing requirements', () => {
  const brief = buildBaseBrief({
    scopeRisks: [
      {
        id: 'risk-exact',
        title: 'Audit encryption overhead',
        dimension: 'Security & Compliance',
        severity: 'High',
        likelihood: 'Medium',
        mitigation: 'Benchmark AES-256 key rotation.',
        evidenceQuote:
          'All clinical records must be encrypted at rest using AES-256 and audited.',
        relatedRequirementIds: [],
        status: 'pending',
      },
      {
        id: 'risk-paraphrase-amb',
        title: 'Unclear staff UX expectations',
        dimension: 'Ambiguity Exposure',
        severity: 'Medium',
        likelihood: 'High',
        mitigation: 'Agree on p95 latency targets with clinic staff.',
        evidenceQuote: 'The portal should feel fast and modern for every clinic staff member.',
        relatedRequirementIds: [],
        status: 'pending',
      },
      {
        id: 'risk-subclause-missing-grounded',
        title: 'Masking ambiguity in downloads',
        dimension: 'Security & Compliance',
        severity: 'High',
        likelihood: 'Medium',
        mitigation: 'Specify PII redaction rules.',
        evidenceQuote: 'mask patient identifiers',
        relatedRequirementIds: [],
        status: 'pending',
      },
    ],
    conflicts: [
      {
        id: 'conf-csv-masking',
        title: 'Raw CSV Download vs Mandatory Identifier Masking',
        statementA: 'Admins download unredacted CSV files.',
        quoteA:
          'Admin users can download encrypted patient summaries as raw unredacted CSV files.',
        statementB: 'Downloaded files must mask patient identifiers.',
        quoteB:
          'Compliance rules require all downloaded data files to mask patient identifiers.',
        explanation: 'Unredacted admin downloads violate mandatory masking rule.',
        severity: 'Critical',
        coexistencePossible: true,
        relatedRequirementIds: [],
        suggestedQuestion: 'Should admin CSV exports also mask patient identifiers?',
        resolutionStatus: 'unresolved',
      },
    ],
  });

  const grounded = groundBriefEvidence(brief, MULTI_SENTENCE_SOURCE);

  assert.deepEqual(grounded.scopeRisks[0].relatedRequirementIds, ['req-2']);
  assert.deepEqual(grounded.scopeRisks[1].relatedRequirementIds, ['amb-1']);
  assert.deepEqual(grounded.scopeRisks[2].relatedRequirementIds, ['miss-grounded']);
  assert.deepEqual(grounded.conflicts?.[0].relatedRequirementIds, [
    'req-4',
    'miss-grounded',
  ]);
});

test('Unrelated quote with weak keyword overlap must not create a relationship', () => {
  const sourceWithExtraNote = [
    MULTI_SENTENCE_SOURCE,
    '=== SOURCE DOCUMENT: ops-memo.txt ===',
    'Finance team must verify weekly patient clinic reports during monthly close.',
  ].join('\n\n');

  const brief = buildBaseBrief({
    scopeRisks: [
      {
        id: 'risk-keyword-trap',
        title: 'Finance patient clinical reporting effort',
        dimension: 'Scope Creep',
        severity: 'Medium',
        likelihood: 'Medium',
        mitigation: 'Confirm finance close schedule.',
        evidenceQuote:
          'Finance team must verify weekly patient clinic reports during monthly close.',
        relatedRequirementIds: [],
        status: 'pending',
      },
      {
        id: 'risk-ungrounded-miss-quote',
        title: 'Failover SLA risk',
        dimension: 'Technical Complexity',
        severity: 'High',
        likelihood: 'Medium',
        mitigation: 'Confirm region failover SLA.',
        evidenceQuote: 'System must fail over across regions within 30 seconds.',
        relatedRequirementIds: [],
        status: 'pending',
      },
    ],
  });

  const grounded = groundBriefEvidence(brief, sourceWithExtraNote);
  // Shares words like "finance", "weekly", "patient", "clinic" with req-1/req-3/amb-1,
  // yet quotes a distinct sentence — must not link.
  assert.deepEqual(grounded.scopeRisks[0].relatedRequirementIds, []);
  // Must not link to miss-ungrounded because miss-ungrounded has no grounded source evidence.
  assert.deepEqual(grounded.scopeRisks[1].relatedRequirementIds, []);
});

test('Project-wide risk remains unlinked ([])', () => {
  const brief = buildBaseBrief({
    scopeRisks: [
      {
        id: 'risk-project-wide',
        title: 'Cross-vendor coordination bottleneck',
        dimension: 'Timeline Pressure',
        severity: 'High',
        likelihood: 'Medium',
        mitigation: 'Establish weekly cross-vendor alignment checkpoints.',
        evidenceQuote:
          'Cross-vendor governance workshops may impact initial release coordination.',
        relatedRequirementIds: [],
        status: 'pending',
      },
    ],
  });

  const grounded = groundBriefEvidence(brief, MULTI_SENTENCE_SOURCE);
  assert.deepEqual(grounded.scopeRisks[0].relatedRequirementIds, []);
});

test('Long multi-sentence paragraph quote must not link multiple unrelated requirements', () => {
  const entireParagraph =
    'Patients should be able to register using their phone number or email. All clinical records must be encrypted at rest using AES-256 and audited. Weekly CSV reconciliation exports must run for finance.';

  const brief = buildBaseBrief({
    scopeRisks: [
      {
        id: 'risk-long-paragraph',
        title: 'Broad multi-area delivery risk',
        dimension: 'Scope Creep',
        severity: 'Medium',
        likelihood: 'Medium',
        mitigation: 'Break delivery into phased milestones.',
        evidenceQuote: entireParagraph,
        relatedRequirementIds: [],
        status: 'pending',
      },
    ],
  });

  const grounded = groundBriefEvidence(brief, MULTI_SENTENCE_SOURCE);
  assert.deepEqual(grounded.scopeRisks[0].relatedRequirementIds, []);
});

test('Preserves valid catalog-grounded and manual relationships while pruning invalid IDs', () => {
  const brief = buildBaseBrief({
    conflicts: [
      {
        id: 'conf-catalog',
        title: 'Catalog-linked contradiction',
        statementA: 'Admins download unredacted CSV files.',
        quoteA:
          'Admin users can download encrypted patient summaries as raw unredacted CSV files.',
        statementB: 'Compliance requires identifier masking.',
        quoteB:
          'Compliance rules require all downloaded data files to mask patient identifiers.',
        explanation: 'Catalog scan linked both req-4 and indirect req-2 plus invalid-ghost.',
        severity: 'High',
        coexistencePossible: true,
        relatedRequirementIds: ['req-2', 'req-4', 'nonexistent-ghost-id'],
        suggestedQuestion: 'Confirm masking rules for admin exports.',
        resolutionStatus: 'unresolved',
      },
    ],
    scopeRisks: [
      {
        id: 'risk-manual',
        title: 'Manually linked scope risk',
        dimension: 'Timeline Pressure',
        severity: 'Medium',
        likelihood: 'Medium',
        mitigation: 'Track external vendor milestone.',
        evidenceQuote:
          'Cross-vendor governance workshops may impact initial release coordination.',
        relatedRequirementIds: ['req-3', 'bogus-id'],
        status: 'approved',
      },
    ],
  });

  // Simulate sequential /api/conflicts/detect post-processing + general grounding
  const groundedConflicts = groundConflictsEvidence(
    brief.conflicts || [],
    MULTI_SENTENCE_SOURCE
  );
  const augmented = recoverRiskAndConflictRequirementLinks(
    { ...brief, conflicts: groundedConflicts },
    MULTI_SENTENCE_SOURCE
  );
  const sanitized = sanitizeBriefRelationships(augmented);

  assert.deepEqual(sanitized.conflicts?.[0].relatedRequirementIds, [
    'req-2',
    'req-4',
    'miss-grounded',
  ]);
  assert.deepEqual(sanitized.scopeRisks[0].relatedRequirementIds, ['req-3']);

  // Also ensure groundBriefEvidence preserves valid existing relationships
  const validated = validateAnalysisBrief(brief);
  assert.equal(validated.success, true);
  if (!validated.success) return;
  const regrounded = groundBriefEvidence(validated.data, MULTI_SENTENCE_SOURCE);
  assert.deepEqual(regrounded.conflicts?.[0].relatedRequirementIds, [
    'req-2',
    'req-4',
    'miss-grounded',
  ]);
  assert.deepEqual(regrounded.scopeRisks[0].relatedRequirementIds, ['req-3']);
});

test('Parallel extraction discards blindly guessed relatedRequirementIds to prevent ID collisions', async () => {
  const corePayload = {
    projectTitle: 'CareFlow Portal',
    clientName: 'Northstar Health',
    executiveSummary: 'Patient portal with AES-256 encryption and CSV exports.',
    projectObjectives: ['Ship encrypted intake portal'],
    targetUsers: ['Patients', 'Admins'],
    inScope: ['Registration', 'Encryption', 'CSV Downloads'],
    outOfScope: ['Native apps'],
    readinessIndex: 74,
    readinessVerdict: 'Needs Clarification',
    readinessRationale: 'Contradiction in CSV masking.',
    readinessBreakdown: { clarity: 75, completeness: 72, feasibility: 75, alignment: 74 },
    confirmedRequirements: [
      {
        id: 'req-1',
        title: 'Patient Registration',
        description: 'Patients register using phone or email.',
        category: 'Auth',
        requirementType: 'Functional',
        acceptanceCriteria: ['Patients register via phone or email.'],
        priority: 'Must-Have',
        evidenceQuote:
          'Patients should be able to register using their phone number or email.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'req-2',
        title: 'AES-256 Encryption',
        description: 'Encrypt clinical records with AES-256.',
        category: 'Security',
        requirementType: 'Non-Functional',
        nfrCategory: 'Security',
        acceptanceCriteria: ['Records encrypted at rest with AES-256.'],
        priority: 'Must-Have',
        evidenceQuote:
          'All clinical records must be encrypted at rest using AES-256 and audited.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'req-3',
        title: 'Admin Raw CSV Download',
        description: 'Admins download raw unredacted CSV files.',
        category: 'Reporting',
        requirementType: 'Functional',
        acceptanceCriteria: ['Admins export CSV summaries.'],
        priority: 'Should-Have',
        evidenceQuote:
          'Admin users can download encrypted patient summaries as raw unredacted CSV files.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
    ],
    ambiguousRequirements: [
      {
        id: 'amb-1',
        title: 'Staff UX Speed',
        description: 'Fast and modern portal target.',
        requirementType: 'Non-Functional',
        nfrCategory: 'Performance',
        ambiguityReason: 'No numeric latency SLA.',
        suggestedInterpretation: 'Agree on p95 target.',
        evidenceQuote:
          'The portal should feel fast and modern for every clinic staff member.',
        classification: 'Inferred',
        interpretationConfidence: 'Medium',
        status: 'pending',
      },
    ],
    missingRequirements: [
      {
        id: 'miss-1',
        title: 'Audit Retention Window',
        description: 'Log retention duration unspecified.',
        rationale: 'Needed for compliance archiving.',
        impact: 'Medium',
        category: 'Compliance',
        requirementType: 'Non-Functional',
        nfrCategory: 'Compliance',
        status: 'pending',
      },
    ],
    prioritisedQuestions: [
      {
        id: 'q-1',
        question: 'Should admin CSV exports be redacted?',
        priority: 'P0',
        targetStakeholder: 'Compliance Lead',
        context: 'Resolves raw download conflict.',
        relatedRequirementIds: ['req-3'],
        status: 'pending',
      },
    ],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Portal Core',
        description: 'Auth and encryption.',
        acceptanceCriteria: 'Works securely.',
        phase: 'Phase 1: Foundation',
        relatedRequirementIds: ['req-1', 'req-2'],
        completed: false,
      },
    ],
    assumptions: [],
    constraints: [],
  };

  // Simulate parallel Risk & Conflict call blindly guessing 'req-1' (collision with Patient Registration!)
  const riskPayload = {
    riskRadar: [
      { axis: 'Ambiguity Exposure', score: 50, summary: 'UX SLA open.' },
      { axis: 'Scope Creep', score: 45, summary: 'Bounded.' },
      { axis: 'Technical Complexity', score: 55, summary: 'AES-256 encryption.' },
      { axis: 'Timeline Pressure', score: 60, summary: 'Vendor workshops.' },
      { axis: 'Integration Risk', score: 40, summary: 'Minimal.' },
      { axis: 'Security & Compliance', score: 75, summary: 'CSV vs masking.' },
    ],
    scopeRisks: [
      {
        id: 'risk-encryption',
        title: 'Encryption key lifecycle complexity',
        dimension: 'Security & Compliance',
        severity: 'High',
        likelihood: 'Medium',
        mitigation: 'Automate KMS key rotation.',
        evidenceQuote:
          'All clinical records must be encrypted at rest using AES-256 and audited.',
        // Wrong parallel guess: collides with req-1 (Patient Registration)!
        relatedRequirementIds: ['req-1'],
        status: 'pending',
      },
      {
        id: 'risk-global',
        title: 'Cross-vendor workshop delays',
        dimension: 'Timeline Pressure',
        severity: 'Medium',
        likelihood: 'Medium',
        mitigation: 'Set governance schedule early.',
        evidenceQuote:
          'Cross-vendor governance workshops may impact initial release coordination.',
        // Wrong parallel guess on a project-wide risk
        relatedRequirementIds: ['req-1', 'req-2'],
        status: 'pending',
      },
    ],
    conflicts: [
      {
        id: 'conf-1',
        title: 'Raw CSV vs Masking',
        statementA: 'Admins download unredacted CSV files.',
        quoteA:
          'Admin users can download encrypted patient summaries as raw unredacted CSV files.',
        statementB: 'All records must be audited and encrypted.',
        quoteB:
          'All clinical records must be encrypted at rest using AES-256 and audited.',
        explanation: 'Sensitive raw CSV export undermines record protection.',
        severity: 'High',
        coexistencePossible: true,
        // Wrong parallel guess: collides with req-1!
        relatedRequirementIds: ['req-1'],
        suggestedQuestion: 'Should admin CSV exports mask sensitive columns?',
        resolutionStatus: 'unresolved',
      },
    ],
  };

  const mockRunner = async (params: GeminiGenerateParams) => {
    if (params.systemInstruction.includes('CLARIVO Risk & Conflict Intelligence')) {
      return { text: JSON.stringify(riskPayload) };
    }
    return { text: JSON.stringify(corePayload) };
  };

  const { brief } = await executeAnalyzePipeline(
    { rawInput: MULTI_SENTENCE_SOURCE, deferDependencies: true },
    { generate: mockRunner }
  );

  // Blindly guessed 'req-1' is discarded; deterministic grounding recovers exact quote-backed IDs:
  assert.deepEqual(brief.scopeRisks[0].relatedRequirementIds, ['req-2']);
  assert.deepEqual(brief.scopeRisks[1].relatedRequirementIds, []);
  assert.deepEqual(brief.conflicts?.[0].relatedRequirementIds, ['req-3', 'req-2']);
});
