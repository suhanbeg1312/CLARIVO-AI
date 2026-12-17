import assert from 'node:assert/strict';
import test from 'node:test';
import {
  groundBriefEvidence,
  hydrateLegacyBriefMetadata,
  inferNfrCategory,
  inferRequirementType,
  migrateRequirementReferences,
  resolveRequirementInfo,
  resolveRequirementLabel,
} from '../src/lib/evidence.ts';
import { validateAnalysisBrief, validateStoredProjects } from '../src/lib/validation.ts';
import type { AnalysisBrief, ClarivoProject } from '../src/types/clarivo.ts';

const LEGACY_RAW_INPUT = [
  '=== SOURCE DOCUMENT: discovery-email.txt ===',
  'Patients should be able to register using their phone number or email.',
  'All patient records must be encrypted at rest using AES-256 and audited.',
  'The application must launch by Q4 2026 under a fixed $80k budget.',
].join('\n\n');

function buildLegacyBrief(): AnalysisBrief {
  return {
    projectTitle: 'Patient Portal',
    clientName: 'Northstar Health',
    executiveSummary: 'Patient intake and compliance portal.',
    projectObjectives: ['Launch intake workflow'],
    targetUsers: ['Patients', 'Clinic Staff'],
    inScope: ['Registration', 'Audit encryption'],
    outOfScope: ['Native iOS app'],
    readinessIndex: 74,
    readinessVerdict: 'Needs Clarification',
    readinessRationale: 'Core flows clear; SLA metrics open.',
    readinessBreakdown: {
      clarity: 76,
      completeness: 72,
      feasibility: 75,
      alignment: 73,
    },
    confirmedRequirements: [
      {
        id: 'req-1',
        reqCode: 'REQ-001',
        title: 'Patient Registration',
        description: 'Allow patients to sign up using email or phone number.',
        category: 'Auth',
        priority: 'Must-Have',
        evidenceQuote:
          'Patients should be able to register using their phone number or email.',
        status: 'approved',
      },
      {
        id: 'req-2',
        title: 'At-Rest Encryption & Audit Logging',
        description: 'Encrypt all patient records with AES-256.',
        category: 'Security',
        priority: 'Must-Have',
        evidenceQuote:
          'All patient records must be encrypted at rest using AES-256 and audited.',
        status: 'pending',
      },
      {
        id: 'req-3',
        title: 'Fixed Launch Deadline & Budget',
        description: 'Deliver Phase 1 launch by Q4 2026 within fixed budget.',
        category: 'Budget & Timeline',
        priority: 'Must-Have',
        evidenceQuote:
          'The application must launch by Q4 2026 under a fixed $80k budget.',
        status: 'pending',
      },
    ],
    ambiguousRequirements: [
      {
        id: 'amb-1',
        title: 'OTP Delivery Provider',
        description: 'SMS provider for phone verification is unspecified.',
        ambiguityReason: 'No vendor named.',
        suggestedInterpretation: 'Use Twilio Verify for SMS OTP.',
        evidenceQuote:
          'Patients should be able to register using their phone number or email.',
        status: 'pending',
      },
    ],
    missingRequirements: [
      {
        id: 'miss-1',
        title: 'API Uptime & Latency SLA',
        description: 'Target availability and p95 latency targets omitted.',
        rationale: 'Required for production hosting architecture.',
        impact: 'High',
        category: 'Performance',
        status: 'pending',
      },
    ],
    prioritisedQuestions: [
      {
        id: 'q-1',
        question: 'Which SMS vendor is approved?',
        priority: 'P0',
        targetStakeholder: 'CTO',
        context: 'Blocks OTP integration',
        relatedRequirementIds: ['req-1', 'amb-1'],
        status: 'pending',
      },
    ],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Registration & Encryption Foundation',
        description: 'Auth onboarding and encrypted storage layer.',
        acceptanceCriteria: 'Patients can register and records encrypt cleanly.',
        phase: 'Phase 1: Foundation',
        relatedRequirementIds: ['req-1', 'req-2'],
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Scope Creep', score: 45, summary: 'Moderate' },
      { axis: 'Technical Complexity', score: 50, summary: 'Moderate' },
      { axis: 'Security & Compliance', score: 70, summary: 'High' },
      { axis: 'Timeline Feasibility', score: 65, summary: 'Moderate' },
    ],
    scopeRisks: [
      {
        id: 'risk-1',
        title: 'Fixed deadline risk',
        dimension: 'Timeline Feasibility',
        severity: 'High',
        likelihood: 'Medium',
        mitigation: 'Freeze Phase 1 scope early.',
        evidenceQuote:
          'The application must launch by Q4 2026 under a fixed $80k budget.',
        relatedRequirementIds: ['req-3'],
        status: 'pending',
      },
    ],
  };
}

test('Legacy brief without new fields validates and hydrates sensible defaults', () => {
  const legacy = buildLegacyBrief();
  const validation = validateAnalysisBrief(legacy);
  assert.equal(validation.success, true);
  if (!validation.success) return;

  assert.deepEqual(validation.data.assumptions, []);
  assert.deepEqual(validation.data.constraints, []);

  const hydrated = hydrateLegacyBriefMetadata(validation.data, LEGACY_RAW_INPUT);

  // REQ-001 preserved, REQ-002..REQ-005 assigned deterministically
  assert.equal(hydrated.confirmedRequirements[0].reqCode, 'REQ-001');
  assert.equal(hydrated.confirmedRequirements[1].reqCode, 'REQ-002');
  assert.equal(hydrated.confirmedRequirements[2].reqCode, 'REQ-003');
  assert.equal(hydrated.ambiguousRequirements[0].reqCode, 'REQ-004');
  assert.equal(hydrated.missingRequirements[0].reqCode, 'REQ-005');

  // Inferred requirementType & nfrCategory defaults
  assert.equal(hydrated.confirmedRequirements[0].requirementType, 'Functional');
  assert.equal(hydrated.confirmedRequirements[0].nfrCategory, undefined);
  assert.equal(hydrated.confirmedRequirements[1].requirementType, 'Non-Functional');
  assert.equal(hydrated.confirmedRequirements[1].nfrCategory, 'Security');
  assert.equal(hydrated.confirmedRequirements[2].requirementType, 'Constraint');
  assert.equal(hydrated.missingRequirements[0].requirementType, 'Non-Functional');
  assert.equal(hydrated.missingRequirements[0].nfrCategory, 'Performance');

  // Missing acceptanceCriteria remains optional / undefined when omitted
  assert.equal(hydrated.confirmedRequirements[0].acceptanceCriteria, undefined);
  assert.equal(hydrated.ambiguousRequirements[0].suggestedAcceptanceCriteria, undefined);

  // Structured arrays initialized
  assert.deepEqual(hydrated.assumptions, []);
  assert.deepEqual(hydrated.constraints, []);
});

test('Explicit requirementType, nfrCategory, and acceptanceCriteria are preserved and cleaned', () => {
  const brief = buildLegacyBrief();
  brief.confirmedRequirements[0].requirementType = 'Non-Functional';
  brief.confirmedRequirements[0].nfrCategory = 'Accessibility';
  brief.confirmedRequirements[0].acceptanceCriteria = [
    '  Form exposes ARIA labels for phone and email fields.  ',
    '   ',
    'Screen reader announces validation errors.',
  ];
  brief.ambiguousRequirements[0].acceptanceCriteria = ['Supports SMS OTP'];
  brief.ambiguousRequirements[0].suggestedAcceptanceCriteria = [
    '  Delivers OTP within 10 seconds  ',
    '',
  ];

  const validated = validateAnalysisBrief(brief);
  assert.equal(validated.success, true);
  if (!validated.success) return;

  const hydrated = hydrateLegacyBriefMetadata(validated.data, LEGACY_RAW_INPUT);
  assert.equal(hydrated.confirmedRequirements[0].requirementType, 'Non-Functional');
  assert.equal(hydrated.confirmedRequirements[0].nfrCategory, 'Accessibility');
  assert.deepEqual(hydrated.confirmedRequirements[0].acceptanceCriteria, [
    'Form exposes ARIA labels for phone and email fields.',
    'Screen reader announces validation errors.',
  ]);
  assert.deepEqual(hydrated.ambiguousRequirements[0].acceptanceCriteria, [
    'Supports SMS OTP',
  ]);
  assert.deepEqual(hydrated.ambiguousRequirements[0].suggestedAcceptanceCriteria, [
    'Delivers OTP within 10 seconds',
  ]);

  assert.equal(
    inferRequirementType({ category: 'Auth', title: 'Login', description: 'Email login' }),
    'Functional'
  );
  assert.equal(
    inferNfrCategory({ title: 'WCAG 2.1 AA support' }),
    'Accessibility'
  );
});

test('Assumptions and constraints normalize cleanly with source attribution and reference migration', () => {
  const brief = buildLegacyBrief();
  brief.assumptions = [
    {
      id: '  asm-1 ',
      statement: '  Clinic staff already have Google Workspace SSO accounts.  ',
      basis: '  Client uses Google Workspace domain for intake emails.  ',
      riskIfWrong: '  Requires building standalone password reset flow.  ',
      relatedRequirementIds: ['req-1', 'req-1', 'amb-1'],
      status: 'pending',
    },
  ];
  brief.constraints = [
    {
      id: ' con-1 ',
      category: '  Budget  ',
      statement: '  Phase 1 total delivery cost cannot exceed $80k.  ',
      impact: '  Requires deferring native mobile apps to Phase 2.  ',
      evidenceQuote:
        'The application must launch by Q4 2026 under a fixed $80k budget.',
    },
  ];

  const validated = validateAnalysisBrief(brief);
  assert.equal(validated.success, true);
  if (!validated.success) return;

  const hydrated = hydrateLegacyBriefMetadata(validated.data, LEGACY_RAW_INPUT);
  assert.equal(hydrated.assumptions?.length, 1);
  assert.equal(hydrated.assumptions?.[0].id, 'asm-1');
  assert.equal(
    hydrated.assumptions?.[0].statement,
    'Clinic staff already have Google Workspace SSO accounts.'
  );
  assert.deepEqual(hydrated.assumptions?.[0].relatedRequirementIds, ['req-1', 'amb-1']);

  assert.equal(hydrated.constraints?.length, 1);
  assert.equal(hydrated.constraints?.[0].id, 'con-1');
  assert.equal(hydrated.constraints?.[0].category, 'Budget');
  assert.equal(hydrated.constraints?.[0].sourceDocument, 'discovery-email.txt');

  // Verify migrateRequirementReferences updates assumptions too
  const migrated = migrateRequirementReferences(
    hydrated,
    new Map([['req-1', 'miss-unverified-req-1']])
  );
  assert.deepEqual(migrated.assumptions?.[0].relatedRequirementIds, [
    'miss-unverified-req-1',
    'amb-1',
  ]);
});

test('Requirement ID preservation on demotion and resolveRequirementLabel helper', () => {
  const brief = buildLegacyBrief();
  brief.confirmedRequirements[1] = {
    ...brief.confirmedRequirements[1],
    id: 'req-unverified',
    reqCode: 'REQ-002',
    title: 'Mars Quantum Ledger',
    description: 'Deploy quantum blockchain smart contracts on Mars.',
    requirementType: 'Non-Functional',
    nfrCategory: 'Security',
    acceptanceCriteria: ['Reject unauthenticated API access'],
    evidenceQuote: 'System must deploy quantum blockchain keys on Mars.',
  };
  // Create an ID collision in missingRequirements to trigger miss-unverified- migration
  brief.missingRequirements.push({
    id: 'req-unverified',
    reqCode: 'REQ-005',
    title: 'Colliding gap',
    description: 'Existing gap with colliding ID',
    rationale: 'Collision test',
    impact: 'Low',
    category: 'Ops',
    status: 'pending',
  });
  brief.assumptions = [
    {
      id: 'asm-1',
      statement: 'Assume HSM key management.',
      basis: 'Security requirement',
      riskIfWrong: 'Key rotation rework',
      relatedRequirementIds: ['req-unverified'],
      status: 'pending',
    },
  ];
  brief.prioritisedQuestions[0].relatedRequirementIds = ['req-1', 'req-unverified'];

  const grounded = groundBriefEvidence(brief, LEGACY_RAW_INPUT);
  const demoted = grounded.missingRequirements.find(
    (m) => m.id === 'miss-unverified-req-unverified'
  );
  assert.ok(demoted);
  assert.equal(demoted.reqCode, 'REQ-002');
  assert.equal(demoted.requirementType, 'Non-Functional');
  assert.equal(demoted.nfrCategory, 'Security');
  assert.deepEqual(demoted.acceptanceCriteria, [
    'Reject unauthenticated API access',
  ]);
  assert.equal(demoted.evidenceStatus, 'unverified_needs_review');
  assert.equal(demoted.evidenceVerified, false);

  // Migrated references across questions and assumptions
  assert.ok(
    grounded.prioritisedQuestions[0].relatedRequirementIds?.includes(
      'miss-unverified-req-unverified'
    )
  );
  assert.deepEqual(grounded.assumptions?.[0].relatedRequirementIds, [
    'miss-unverified-req-unverified',
  ]);

  // resolveRequirementLabel & resolveRequirementInfo resolve internal IDs, codes, and unknown fallback
  assert.equal(
    resolveRequirementLabel(grounded, 'req-1'),
    'REQ-001 · Patient Registration'
  );
  assert.equal(
    resolveRequirementLabel(grounded, 'miss-unverified-req-unverified'),
    'REQ-002 · Mars Quantum Ledger'
  );
  assert.equal(
    resolveRequirementLabel(grounded, 'req-1', { includeTitle: false }),
    'REQ-001'
  );
  assert.equal(
    resolveRequirementLabel(grounded, 'REQ-001'),
    'REQ-001 · Patient Registration'
  );
  assert.equal(resolveRequirementLabel(grounded, 'unknown-id'), 'unknown-id');
  const info = resolveRequirementInfo(grounded, 'amb-1');
  assert.equal(info?.kind, 'ambiguous');
  assert.equal(info?.title, 'OTP Delivery Provider');
});

test('Stored projects validation and Firestore top-level key allowlist compatibility', () => {
  const brief = hydrateLegacyBriefMetadata(buildLegacyBrief(), LEGACY_RAW_INPUT);
  brief.assumptions = [
    {
      id: 'asm-1',
      statement: 'Assume single tenant deployment.',
      basis: 'Single organization client',
      riskIfWrong: 'Need tenant isolation middleware',
      relatedRequirementIds: ['req-1'],
      status: 'pending',
    },
  ];
  brief.constraints = [
    {
      id: 'con-1',
      category: 'Timeline',
      statement: 'Q4 2026 launch window',
      impact: 'Limits Phase 1 integrations',
    },
  ];

  const project: ClarivoProject = {
    id: 'clarivo-proj-1',
    rawInput: LEGACY_RAW_INPUT,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    brief,
  };

  const stored = validateStoredProjects([project]);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].brief.assumptions?.length, 1);
  assert.equal(stored[0].brief.constraints?.length, 1);

  // Verify keys match firestore.rules isValidBriefMap allowlist exactly
  const firestoreAllowedBriefKeys = new Set([
    'projectTitle',
    'clientName',
    'executiveSummary',
    'projectObjectives',
    'targetUsers',
    'inScope',
    'outOfScope',
    'readinessIndex',
    'readinessVerdict',
    'readinessRationale',
    'readinessBreakdown',
    'confirmedRequirements',
    'ambiguousRequirements',
    'missingRequirements',
    'prioritisedQuestions',
    'functionalDeliverables',
    'riskRadar',
    'scopeRisks',
    'conflicts',
    'changeProposals',
    'dependencies',
    'testCases',
    'documents',
    'suggestions',
    'assumptions',
    'constraints',
  ]);

  const briefKeys = Object.keys(stored[0].brief);
  for (const key of briefKeys) {
    assert.ok(
      firestoreAllowedBriefKeys.has(key),
      `Unexpected top-level brief key "${key}" not present in firestore.rules allowlist`
    );
  }
});
