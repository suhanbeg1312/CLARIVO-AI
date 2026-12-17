import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AiResponseError,
  executeAnalyzePipeline,
  executeDependencySuggestPipeline,
  executeTestCaseGenerationPipeline,
  type GeminiGenerateParams,
} from '../server/app.ts';
import {
  evaluateEditedEvidence,
  hydrateLegacyBriefMetadata,
  resolveRequirementLabel,
  sanitizeBriefRelationships,
  verifyQuoteMatch,
} from '../src/lib/evidence.ts';
import { validateAnalysisBrief } from '../src/lib/validation.ts';
import type { AnalysisBrief } from '../src/types/clarivo.ts';

const MULTI_DOC_RAW = [
  '=== SOURCE DOCUMENT: client-email.txt ===',
  'Patients should be able to register using their phone number or email.',
  'The portal should be fast and feel modern for patients.',
  '=== SOURCE DOCUMENT: compliance-rfp.pdf ===',
  'All patient records must be encrypted at rest using AES-256 and audited.',
  'The application must launch by Q4 2026 under a fixed $80k budget.',
].join('\n\n');

function buildMockCorePayload(overrides: Record<string, unknown> = {}) {
  return {
    projectTitle: 'CareFlow Patient Portal',
    clientName: 'Northstar Health',
    executiveSummary: 'Patient intake portal with encrypted records and Q4 launch.',
    projectObjectives: [
      'Enable patient phone/email registration',
      'Enforce AES-256 storage encryption and audit logging',
    ],
    targetUsers: ['Patients', 'Clinic Staff'],
    inScope: ['Patient registration', 'Encrypted clinical record storage'],
    outOfScope: ['Native iOS mobile app'],
    readinessIndex: 76,
    readinessVerdict: 'Needs Clarification',
    readinessRationale: 'Core capabilities defined; performance SLAs remain ambiguous.',
    readinessBreakdown: {
      clarity: 74,
      completeness: 72,
      feasibility: 80,
      alignment: 78,
    },
    confirmedRequirements: [
      {
        id: 'req-1',
        title: 'Patient Registration',
        description: 'Allow patients to register with phone number or email.',
        category: 'Authentication',
        requirementType: 'Functional',
        nfrCategory: '', // empty optional string from model should clean out cleanly
        acceptanceCriteria: [
          '- Patient can submit registration with valid phone number or email.',
          '  Patient can submit registration with valid phone number or email.  ',
          'Duplicate email or phone triggers a validation error.',
        ],
        priority: 'Must-Have',
        evidenceQuote:
          'Patients should be able to register using their phone number or email.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'req-2',
        title: 'At-Rest AES-256 Encryption & Auditability',
        description: 'Encrypt patient records with AES-256 and record audit logs.',
        category: 'Security',
        requirementType: 'Non-Functional',
        nfrCategory: 'Security',
        acceptanceCriteria: [
          'Patient records are stored using AES-256 encryption at rest.',
          'Access and mutation events write immutable audit entries.',
        ],
        priority: 'Must-Have',
        evidenceQuote:
          'All patient records must be encrypted at rest using AES-256 and audited.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'req-3',
        title: 'Q4 2026 Fixed Budget Delivery',
        description: 'Deliver Phase 1 by Q4 2026 within $80k budget cap.',
        category: 'Timeline & Budget',
        requirementType: 'Constraint',
        acceptanceCriteria: ['Phase 1 release scope fits within $80k budget by Q4 2026.'],
        priority: 'Must-Have',
        evidenceQuote:
          'The application must launch by Q4 2026 under a fixed $80k budget.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
    ],
    ambiguousRequirements: [
      {
        id: 'amb-1',
        title: 'Portal Speed & Modern UX',
        description: 'Client asked for fast performance without numeric targets.',
        requirementType: 'Non-Functional',
        nfrCategory: 'Performance',
        suggestedAcceptanceCriteria: [
          'Provisional: Initial portal page interactive within agreed p95 target.',
        ],
        ambiguityReason: 'Uses subjective "fast" and "modern" without latency SLA.',
        suggestedInterpretation: 'Agree on concrete p95 latency and responsive UI targets.',
        evidenceQuote: 'The portal should be fast and feel modern for patients.',
        classification: 'Inferred',
        interpretationConfidence: 'Medium',
        status: 'pending',
      },
    ],
    missingRequirements: [
      {
        id: 'miss-1',
        title: 'Session Timeout & MFA Policy',
        description: 'Idle session expiration and MFA rules for clinic staff are unstated.',
        rationale: 'Needed before implementing staff clinical portal access.',
        impact: 'High',
        category: 'Security',
        requirementType: 'Non-Functional',
        nfrCategory: 'Security',
        // Simulate accidental AI hallucination of acceptanceCriteria on a missing req:
        acceptanceCriteria: ['System must enforce 15-minute idle timeout.'],
        interpretationConfidence: 'Medium',
        status: 'pending',
      },
    ],
    prioritisedQuestions: [
      {
        id: 'q-1',
        question: 'What p95 latency target defines "fast" for patient intake?',
        priority: 'P0',
        targetStakeholder: 'CTO',
        context: 'Clarifies performance SLA before architecture lock.',
        relatedRequirementIds: ['amb-1', 'req-999-broken', 'REQ-001'],
        status: 'pending',
      },
    ],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Patient Onboarding & Encrypted Vault',
        description: 'Registration flow and encrypted clinical database.',
        acceptanceCriteria: 'Patients register and records store encrypted.',
        phase: 'Phase 1: Foundation',
        relatedRequirementIds: ['req-1', 'req-2', 'missing-fake-id'],
        completed: false,
      },
    ],
    assumptions: [
      {
        id: 'asm-1',
        statement: '  SMS OTP costs are covered by Northstar Health Twilio account.  ',
        basis: '  Phone registration requested without telecom vendor details.  ',
        riskIfWrong: '  Hosting budget must absorb SMS delivery fees.  ',
        relatedRequirementIds: ['req-1', 'req-nonexistent'],
        status: 'pending',
      },
    ],
    constraints: [
      {
        id: 'con-1',
        category: 'Budget',
        statement: 'Total Phase 1 delivery must stay within $80k.',
        impact: 'Defers non-critical secondary integrations to Phase 2.',
        evidenceQuote:
          'The application must launch by Q4 2026 under a fixed $80k budget.',
      },
      {
        id: 'con-fabricated',
        category: 'Compliance',
        statement: 'Must run exclusively on bare-metal servers in Antarctica.',
        impact: 'Impossible hosting constraint.',
        evidenceQuote: 'Client mandates bare-metal servers in Antarctica.',
      },
    ],
    ...overrides,
  };
}

function buildMockRiskPayload(overrides: Record<string, unknown> = {}) {
  return {
    riskRadar: [
      { axis: 'Ambiguity Exposure', score: 58, summary: 'Unquantified latency goal.' },
      { axis: 'Scope Creep', score: 45, summary: 'Bounded MVP scope.' },
      { axis: 'Technical Complexity', score: 50, summary: 'Standard auth + AES-256.' },
      { axis: 'Timeline Pressure', score: 70, summary: 'Fixed Q4 launch.' },
      { axis: 'Integration Risk', score: 40, summary: 'OTP vendor open.' },
      { axis: 'Security & Compliance', score: 72, summary: 'Clinical data encryption.' },
    ],
    scopeRisks: [
      {
        id: 'risk-1',
        title: 'Fixed Q4 budget & deadline squeeze',
        dimension: 'Timeline Pressure',
        severity: 'High',
        likelihood: 'Medium',
        mitigation: 'Lock Phase 1 MVP early.',
        evidenceQuote:
          'The application must launch by Q4 2026 under a fixed $80k budget.',
        relatedRequirementIds: ['req-3', 'invalid-risk-ref'],
        status: 'pending',
      },
    ],
    conflicts: [],
    ...overrides,
  };
}

function createMockGeminiRunner(handlers: {
  core?: (params: GeminiGenerateParams) => Promise<{ text?: string }>;
  risk?: (params: GeminiGenerateParams) => Promise<{ text?: string }>;
  deps?: (params: GeminiGenerateParams) => Promise<{ text?: string }>;
  testCases?: (params: GeminiGenerateParams) => Promise<{ text?: string }>;
}) {
  return async (params: GeminiGenerateParams) => {
    const sys = params.systemInstruction;
    if (sys.includes('CLARIVO Risk & Conflict Intelligence')) {
      if (!handlers.risk) throw new Error('Unexpected risk call');
      return handlers.risk(params);
    }
    if (sys.includes('CLARIVO Dependency Architect') || sys.includes('Map 3-6 key directional dependencies')) {
      if (!handlers.deps) throw new Error('Unexpected dependency call');
      return handlers.deps(params);
    }
    if (sys.includes('CLARIVO QA & Acceptance Criteria Architect')) {
      if (!handlers.testCases) throw new Error('Unexpected test case call');
      return handlers.testCases(params);
    }
    if (!handlers.core) throw new Error('Unexpected core call');
    return handlers.core(params);
  };
}

test('1-8 & 12: Mocked Gemini extraction classifies types/NFRs, normalizes criteria/assumptions/constraints, attributes docs, and prunes invalid refs', async () => {
  const { brief, partialWarnings } = await executeAnalyzePipeline(
    { rawInput: MULTI_DOC_RAW, deferDependencies: true },
    {
      generate: createMockGeminiRunner({
        core: async () => ({ text: JSON.stringify(buildMockCorePayload()) }),
        risk: async () => ({ text: JSON.stringify(buildMockRiskPayload()) }),
      }),
    }
  );

  assert.deepEqual(partialWarnings, []);

  // 1. Functional, Non-Functional, Constraint classification
  assert.equal(brief.confirmedRequirements[0].requirementType, 'Functional');
  assert.equal(brief.confirmedRequirements[0].nfrCategory, undefined);
  assert.equal(brief.confirmedRequirements[1].requirementType, 'Non-Functional');
  assert.equal(brief.confirmedRequirements[2].requirementType, 'Constraint');

  // 2. Specific NFR category assignment (not blindly General)
  assert.equal(brief.confirmedRequirements[1].nfrCategory, 'Security');
  assert.equal(brief.ambiguousRequirements[0].requirementType, 'Non-Functional');
  assert.equal(brief.ambiguousRequirements[0].nfrCategory, 'Performance');
  assert.equal(brief.missingRequirements[0].requirementType, 'Non-Functional');
  assert.equal(brief.missingRequirements[0].nfrCategory, 'Security');

  // 3. Acceptance criteria normalized & deduplicated on confirmed requirements
  assert.deepEqual(brief.confirmedRequirements[0].acceptanceCriteria, [
    'Patient can submit registration with valid phone number or email.',
    'Duplicate email or phone triggers a validation error.',
  ]);

  // 4. Ambiguous requirement suggestedAcceptanceCriteria stays provisional & NOT verified_verbatim unless quote is verbatim
  assert.deepEqual(brief.ambiguousRequirements[0].suggestedAcceptanceCriteria, [
    'Provisional: Initial portal page interactive within agreed p95 target.',
  ]);
  assert.equal(brief.ambiguousRequirements[0].acceptanceCriteria, undefined);

  // 5. Missing requirement must NOT receive fabricated acceptanceCriteria
  assert.equal(brief.missingRequirements[0].acceptanceCriteria, undefined);

  // 6. Invalid relatedRequirementIds pruned; REQ-001 resolved to req-1
  assert.deepEqual(brief.prioritisedQuestions[0].relatedRequirementIds, ['amb-1', 'req-1']);
  assert.deepEqual(brief.functionalDeliverables[0].relatedRequirementIds, ['req-1', 'req-2']);
  assert.deepEqual(brief.scopeRisks[0].relatedRequirementIds, ['req-3']);
  assert.deepEqual(brief.assumptions?.[0].relatedRequirementIds, ['req-1']);

  // 7. Assumption normalization
  assert.equal(brief.assumptions?.length, 1);
  assert.equal(
    brief.assumptions?.[0].statement,
    'SMS OTP costs are covered by Northstar Health Twilio account.'
  );

  // 8. Constraint source attribution & rejection of ungrounded fabricated constraints
  assert.equal(brief.constraints?.length, 1);
  assert.equal(brief.constraints?.[0].id, 'con-1');
  assert.equal(brief.constraints?.[0].sourceDocument, 'compliance-rfp.pdf');

  // 12. Existing REQ-NNN resolution & label resolver
  assert.equal(brief.confirmedRequirements[0].reqCode, 'REQ-001');
  assert.equal(brief.confirmedRequirements[1].reqCode, 'REQ-002');
  assert.equal(brief.confirmedRequirements[2].reqCode, 'REQ-003');
  assert.equal(brief.ambiguousRequirements[0].reqCode, 'REQ-004');
  assert.equal(brief.missingRequirements[0].reqCode, 'REQ-005');
  assert.equal(
    resolveRequirementLabel(brief, 'req-2'),
    'REQ-002 · At-Rest AES-256 Encryption & Auditability'
  );
  assert.equal(
    resolveRequirementLabel(brief, 'REQ-004', { includeTitle: false }),
    'REQ-004'
  );
});

test('9-10: Stage 1 evidence verification unchanged and AI interpretations never become verified_verbatim', async () => {
  const source =
    'Patients should be able to register using their phone number or email.';

  // Unsupported addition still rejected
  assert.equal(
    verifyQuoteMatch(
      'Patients should be able to register using their phone number or email on weekends.',
      source
    ),
    'none'
  );
  const edited = evaluateEditedEvidence(
    'Patients should be able to register using their phone number or email on weekends.',
    source,
    { kind: 'confirmed', previousSourceDocument: 'client-email.txt' }
  );
  assert.equal(edited.evidenceStatus, 'unverified_needs_review');
  assert.equal(edited.evidenceVerified, false);

  // AI interpretation + suggestedAcceptanceCriteria + unverified quote cannot earn verified_verbatim
  const { brief } = await executeAnalyzePipeline(
    { rawInput: MULTI_DOC_RAW, deferDependencies: true },
    {
      generate: createMockGeminiRunner({
        core: async () => ({
          text: JSON.stringify(
            buildMockCorePayload({
              ambiguousRequirements: [
                {
                  id: 'amb-1',
                  title: 'Weekend Support',
                  description: 'AI guessed weekend SLA.',
                  requirementType: 'Non-Functional',
                  nfrCategory: 'Availability',
                  suggestedAcceptanceCriteria: [
                    'Support 24/7 registration including weekends.',
                  ],
                  ambiguityReason: 'Operating hours omitted.',
                  suggestedInterpretation:
                    'Support registration 24/7 including weekends.',
                  evidenceQuote:
                    'Patients should be able to register using their phone number or email on weekends.',
                  classification: 'Inferred',
                  interpretationConfidence: 'High',
                  status: 'pending',
                },
              ],
            })
          ),
        }),
        risk: async () => ({ text: JSON.stringify(buildMockRiskPayload()) }),
      }),
    }
  );

  assert.equal(brief.ambiguousRequirements[0].evidenceStatus, 'unverified_needs_review');
  assert.equal(brief.ambiguousRequirements[0].evidenceVerified, false);
  assert.equal(brief.ambiguousRequirements[0].interpretationConfidence, 'Low');
});

test('11: Legacy brief compatibility preserved during hydration & validation', () => {
  const legacyBrief: AnalysisBrief = {
    projectTitle: 'Legacy Intake',
    clientName: 'Acme',
    executiveSummary: 'Legacy brief without Phase 2 fields.',
    projectObjectives: ['Ship portal'],
    targetUsers: ['Customers'],
    inScope: ['Login'],
    outOfScope: ['Mobile'],
    readinessIndex: 70,
    readinessVerdict: 'Needs Clarification',
    readinessRationale: 'Older saved schema.',
    readinessBreakdown: { clarity: 70, completeness: 70, feasibility: 70, alignment: 70 },
    confirmedRequirements: [
      {
        id: 'req-1',
        title: 'User Login',
        description: 'Users sign in via email.',
        category: 'Auth',
        priority: 'Must-Have',
        evidenceQuote:
          'Patients should be able to register using their phone number or email.',
        status: 'approved',
      },
    ],
    ambiguousRequirements: [],
    missingRequirements: [],
    prioritisedQuestions: [],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Auth MVP',
        description: 'Basic login flow.',
        acceptanceCriteria: 'Users can authenticate.',
        phase: 'Phase 1: Foundation',
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Scope Creep', score: 40, summary: 'Low' },
      { axis: 'Technical Complexity', score: 45, summary: 'Moderate' },
      { axis: 'Security & Compliance', score: 50, summary: 'Moderate' },
      { axis: 'Timeline Feasibility', score: 45, summary: 'Moderate' },
    ],
    scopeRisks: [],
  };

  const validated = validateAnalysisBrief(legacyBrief);
  assert.equal(validated.success, true);
  if (!validated.success) return;

  const hydrated = hydrateLegacyBriefMetadata(validated.data, MULTI_DOC_RAW);
  assert.equal(hydrated.confirmedRequirements[0].reqCode, 'REQ-001');
  assert.equal(hydrated.confirmedRequirements[0].requirementType, 'Functional');
  assert.deepEqual(hydrated.assumptions, []);
  assert.deepEqual(hydrated.constraints, []);
});

test('13: Response validation and malformed AI output rejection', async () => {
  // Empty core JSON
  await assert.rejects(
    () =>
      executeAnalyzePipeline(
        { rawInput: MULTI_DOC_RAW, deferDependencies: true },
        {
          generate: createMockGeminiRunner({
            core: async () => ({ text: '   ' }),
            risk: async () => ({ text: JSON.stringify(buildMockRiskPayload()) }),
          }),
        }
      ),
    (err: unknown) =>
      err instanceof AiResponseError && err.status === 502 && err.code === 'INVALID_AI_RESPONSE'
  );

  // Malformed JSON syntax
  await assert.rejects(
    () =>
      executeAnalyzePipeline(
        { rawInput: MULTI_DOC_RAW, deferDependencies: true },
        {
          generate: createMockGeminiRunner({
            core: async () => ({ text: '{bad-json' }),
            risk: async () => ({ text: JSON.stringify(buildMockRiskPayload()) }),
          }),
        }
      ),
    (err: unknown) =>
      err instanceof AiResponseError && err.status === 502 && err.code === 'INVALID_AI_RESPONSE'
  );

  // Structurally invalid payload (bad enum & missing required fields)
  await assert.rejects(
    () =>
      executeAnalyzePipeline(
        { rawInput: MULTI_DOC_RAW, deferDependencies: true },
        {
          generate: createMockGeminiRunner({
            core: async () => ({
              text: JSON.stringify(
                buildMockCorePayload({
                  confirmedRequirements: [
                    {
                      id: 'req-1',
                      title: 'Bad Type',
                      description: 'Invalid requirementType enum',
                      category: 'Auth',
                      requirementType: 'BogusType',
                      priority: 'Must-Have',
                      evidenceQuote: 'Patients should be able to register using their phone number or email.',
                      status: 'pending',
                    },
                  ],
                })
              ),
            }),
            risk: async () => ({ text: JSON.stringify(buildMockRiskPayload()) }),
          }),
        }
      ),
    (err: unknown) =>
      err instanceof AiResponseError && err.status === 502 && err.code === 'INVALID_AI_RESPONSE'
  );
});

test('14: Partial analysis failure handling & downstream dependency/test-case reference pruning', async () => {
  // If Risk & Conflict intelligence fails while Core succeeds, Core brief is still preserved
  const partialResult = await executeAnalyzePipeline(
    { rawInput: MULTI_DOC_RAW, deferDependencies: false },
    {
      generate: createMockGeminiRunner({
        core: async () => ({ text: JSON.stringify(buildMockCorePayload()) }),
        risk: async () => {
          throw new Error('503 UNAVAILABLE');
        },
        deps: async () => {
          throw new Error('timeout');
        },
      }),
    }
  );

  assert.equal(partialResult.brief.confirmedRequirements.length, 3);
  assert.equal(partialResult.brief.riskRadar.length, 6);
  assert.equal(partialResult.partialWarnings.length, 2);

  // Downstream dependency suggestion prunes fabricated requirement IDs while keeping valid reqs & comp-* targets
  const depResult = await executeDependencySuggestPipeline(partialResult.brief, {
    generate: createMockGeminiRunner({
      deps: async () => ({
        text: JSON.stringify({
          dependencies: [
            {
              id: 'dep-valid-req',
              sourceId: 'req-2',
              targetId: 'req-1',
              relationType: 'requires',
              reason: 'Records belong to registered patients.',
            },
            {
              id: 'dep-valid-comp',
              sourceId: 'req-1',
              targetId: 'comp-otp-sms',
              targetLabel: 'SMS OTP Service',
              relationType: 'requires',
              reason: 'Phone registration requires SMS verification.',
            },
            {
              id: 'dep-invalid-req',
              sourceId: 'req-999',
              targetId: 'req-1',
              relationType: 'requires',
              reason: 'Dangling fabricated source.',
            },
          ],
        }),
      }),
    }),
  });
  assert.equal(depResult.dependencies.length, 2);
  assert.deepEqual(
    depResult.dependencies.map((d) => d.id),
    ['dep-valid-req', 'dep-valid-comp']
  );

  // Downstream test case generation prunes orphaned requirement references and preserves valid REQ-NNN links
  const tcResult = await executeTestCaseGenerationPipeline(
    { brief: partialResult.brief },
    {
      generate: createMockGeminiRunner({
        testCases: async () => ({
          text: JSON.stringify({
            testCases: [
              {
                relatedReqId: 'req-1',
                relatedReqCode: 'REQ-001',
                title: 'Register patient with valid email',
                preconditions: 'Portal registration screen is open.',
                acceptanceCriteria: ['Patient receives account confirmation.'],
                steps: ['Enter valid email', 'Submit form'],
                expectedResult: 'Account created.',
                priority: 'Must-Have',
              },
              {
                relatedReqId: 'req-nonexistent',
                relatedReqCode: 'REQ-999',
                title: 'Orphaned hallucinated test',
                preconditions: 'None',
                acceptanceCriteria: ['None'],
                steps: ['Do thing'],
                expectedResult: 'Pass',
                priority: 'Nice-to-Have',
              },
            ],
          }),
        }),
      }),
    }
  );

  assert.equal(tcResult.testCases.length, 1);
  assert.equal(tcResult.testCases[0].relatedReqId, 'req-1');
  assert.equal(tcResult.testCases[0].relatedReqCode, 'REQ-001');
  assert.equal(tcResult.testCases[0].testCaseCode, 'TEST-001');

  // Direct relationship sanitization verification
  const withBrokenLinks = sanitizeBriefRelationships({
    ...partialResult.brief,
    conflicts: [
      {
        id: 'conf-1',
        title: 'Conflict',
        statementA: 'A',
        quoteA: 'Patients should be able to register using their phone number or email.',
        statementB: 'B',
        quoteB: 'The application must launch by Q4 2026 under a fixed $80k budget.',
        explanation: 'Test',
        severity: 'Medium',
        coexistencePossible: true,
        relatedRequirementIds: ['req-1', 'ghost-req'],
        suggestedQuestion: 'Clarify?',
        resolutionStatus: 'unresolved',
      },
    ],
  });
  assert.deepEqual(withBrokenLinks.conflicts?.[0].relatedRequirementIds, ['req-1']);
});
