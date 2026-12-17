import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BriefWorkspace } from '../src/components/BriefWorkspace.tsx';
import { IntakeView } from '../src/components/IntakeView.tsx';
import { ScopeRiskRadar } from '../src/components/ScopeRiskRadar.tsx';
import { ConflictsPanel } from '../src/components/workspace/ConflictsPanel.tsx';
import { EvidenceBadges } from '../src/components/workspace/EvidenceBadges.tsx';
import { TraceabilityPanel } from '../src/components/workspace/TraceabilityPanel.tsx';
import {
  evaluateEditedEvidence,
  extractSourceDocumentSections,
  findHighlightSpanInSource,
  findSourceDocumentForQuote,
  getNextReqCode,
  groundBriefEvidence,
  hydrateLegacyBriefMetadata,
  reconstructDocumentsFromRawInput,
  verifyQuoteMatch,
} from '../src/lib/evidence.ts';
import { formatBriefAsMarkdown } from '../src/lib/exportBrief.ts';
import { validateAnalysisBrief } from '../src/lib/validation.ts';
import type { AnalysisBrief, ClarivoProject } from '../src/types/clarivo.ts';

const REG_SOURCE =
  'Patients should be able to register using their phone number or email.';

test('Test A — Exact quotation receives Verified Verbatim', () => {
  assert.equal(verifyQuoteMatch(REG_SOURCE, REG_SOURCE), 'verbatim');

  const evaluated = evaluateEditedEvidence(REG_SOURCE, REG_SOURCE, {
    kind: 'confirmed',
    previousSourceDocument: 'intake.txt',
  });
  assert.equal(evaluated.evidenceStatus, 'verified_verbatim');
  assert.equal(evaluated.evidenceVerified, true);
  assert.equal(evaluated.interpretationConfidence, 'High');
  assert.equal(evaluated.classification, 'Explicit');
  assert.equal(evaluated.sourceDocument, 'intake.txt');

  const span = findHighlightSpanInSource(REG_SOURCE, REG_SOURCE);
  assert.ok(span);
  assert.equal(span.matchType, 'verbatim');
  assert.equal(span.matchedText, REG_SOURCE);
});

test('Test B — Genuine paraphrase receives Paraphrase Matched', () => {
  const quote =
    'Patients can sign up with either an email address or their phone number.';
  assert.equal(verifyQuoteMatch(quote, REG_SOURCE), 'paraphrase');

  const evaluated = evaluateEditedEvidence(quote, REG_SOURCE, {
    kind: 'confirmed',
    previousSourceDocument: 'intake.txt',
  });
  assert.equal(evaluated.evidenceStatus, 'paraphrase_matched');
  assert.equal(evaluated.evidenceVerified, true);
  assert.equal(evaluated.interpretationConfidence, 'Medium');
  assert.equal(evaluated.classification, 'Inferred');
  assert.equal(evaluated.sourceDocument, 'intake.txt');

  const span = findHighlightSpanInSource(REG_SOURCE, quote);
  assert.ok(span);
  assert.equal(span.matchType, 'paraphrase');
  assert.ok(span.matchedText.includes('Patients should be able to register'));
});

test('Test C — Unsupported added condition ("on weekends") is Unverified · Human Review', () => {
  const quote =
    'Patients should be able to register using their phone number or email on weekends.';
  assert.equal(verifyQuoteMatch(quote, REG_SOURCE), 'none');

  const evaluated = evaluateEditedEvidence(quote, REG_SOURCE, {
    kind: 'confirmed',
    previousSourceDocument: 'intake.txt',
  });
  assert.equal(evaluated.evidenceStatus, 'unverified_needs_review');
  assert.equal(evaluated.evidenceVerified, false);
  assert.equal(evaluated.interpretationConfidence, 'Low');
  assert.equal(evaluated.classification, 'Inferred');
  assert.equal(evaluated.sourceDocument, 'intake.txt');

  // Must not highlight the original sentence as a false paraphrase
  assert.equal(findHighlightSpanInSource(REG_SOURCE, quote), null);

  // Server grounding must also refuse to rescue a quote with unsupported additions
  const briefWithAddedCondition: AnalysisBrief = {
    projectTitle: 'Clinic Portal',
    clientName: 'HealthCo',
    executiveSummary: 'Patient portal.',
    projectObjectives: ['Enable registration'],
    targetUsers: ['Patients'],
    inScope: ['Registration'],
    outOfScope: [],
    readinessIndex: 70,
    readinessVerdict: 'Needs Clarification',
    readinessRationale: 'Draft.',
    readinessBreakdown: { clarity: 70, completeness: 70, feasibility: 70, alignment: 70 },
    confirmedRequirements: [
      {
        id: 'req-1',
        reqCode: 'REQ-001',
        title: 'Patient registration',
        description: 'Register via phone or email on weekends.',
        category: 'Auth',
        priority: 'Must-Have',
        evidenceQuote: quote,
        status: 'pending',
      },
    ],
    ambiguousRequirements: [],
    missingRequirements: [],
    prioritisedQuestions: [],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Auth',
        description: 'Registration flow',
        acceptanceCriteria: 'Works',
        phase: 'Phase 1: Foundation',
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Scope Creep', score: 40, summary: 'Low' },
      { axis: 'Technical Complexity', score: 40, summary: 'Low' },
      { axis: 'Security & Compliance', score: 50, summary: 'Moderate' },
      { axis: 'Timeline Feasibility', score: 40, summary: 'Low' },
    ],
    scopeRisks: [],
  };

  const grounded = groundBriefEvidence(briefWithAddedCondition, REG_SOURCE);
  assert.equal(grounded.confirmedRequirements.length, 0);
  assert.equal(grounded.missingRequirements.length, 1);
  assert.equal(grounded.missingRequirements[0].id, 'req-1');
  assert.equal(
    grounded.missingRequirements[0].evidenceStatus,
    'unverified_needs_review'
  );
  assert.equal(grounded.missingRequirements[0].evidenceVerified, false);
});

test('Test D — Unsupported restriction ("only", narrowing alternatives) is Unverified · Human Review', () => {
  const quoteWithOnly = 'Patients can register only using their phone number.';
  assert.equal(verifyQuoteMatch(quoteWithOnly, REG_SOURCE), 'none');
  assert.equal(findHighlightSpanInSource(REG_SOURCE, quoteWithOnly), null);

  const evalOnly = evaluateEditedEvidence(quoteWithOnly, REG_SOURCE, {
    kind: 'confirmed',
  });
  assert.equal(evalOnly.evidenceStatus, 'unverified_needs_review');
  assert.equal(evalOnly.evidenceVerified, false);

  // Also test silent omission of "or email" without "only"
  const quoteDroppedAlt = 'Patients can register using their phone number.';
  assert.equal(verifyQuoteMatch(quoteDroppedAlt, REG_SOURCE), 'none');
  assert.equal(findHighlightSpanInSource(REG_SOURCE, quoteDroppedAlt), null);
});

test('Test E — Unsupported numerical claim ("in under two seconds") is Unverified · Human Review', () => {
  const speedSource = 'The platform should load quickly.';
  const speedQuote = 'The platform should load in under two seconds.';
  assert.equal(verifyQuoteMatch(speedQuote, speedSource), 'none');
  assert.equal(findHighlightSpanInSource(speedSource, speedQuote), null);

  const evaluated = evaluateEditedEvidence(speedQuote, speedSource, {
    kind: 'confirmed',
  });
  assert.equal(evaluated.evidenceStatus, 'unverified_needs_review');
  assert.equal(evaluated.evidenceVerified, false);
  assert.equal(evaluated.interpretationConfidence, 'Low');
});

test('Test F — Accepted scope change uses Scope Change Derived, never Verified Verbatim', () => {
  const badgeHtml = renderToStaticMarkup(
    React.createElement(EvidenceBadges, {
      reqCode: 'REQ-003',
      classification: 'Explicit',
      evidenceStatus: 'scope_change_derived',
      evidenceVerified: false,
      interpretationConfidence: 'Medium',
    })
  );
  assert.ok(badgeHtml.includes('Scope Change Derived'));
  assert.ok(!badgeHtml.includes('Verified Verbatim'));

  const legacyBrief: AnalysisBrief = {
    projectTitle: 'Portal',
    clientName: 'Acme',
    executiveSummary: 'Portal summary',
    projectObjectives: ['Ship'],
    targetUsers: ['Users'],
    inScope: ['Auth'],
    outOfScope: [],
    readinessIndex: 75,
    readinessVerdict: 'Ready',
    readinessRationale: 'Good',
    readinessBreakdown: { clarity: 75, completeness: 75, feasibility: 75, alignment: 75 },
    confirmedRequirements: [
      {
        id: 'req-chg-1',
        reqCode: 'REQ-003',
        title: 'Stripe Webhooks',
        description: 'Added by accepted proposal.',
        category: 'Billing',
        priority: 'Should-Have',
        evidenceQuote: 'Scope change proposal (chg-1): Add Stripe webhooks',
        evidenceVerified: false,
        evidenceStatus: 'scope_change_derived',
        status: 'approved',
      },
    ],
    ambiguousRequirements: [],
    missingRequirements: [],
    prioritisedQuestions: [],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Billing',
        description: 'Stripe',
        acceptanceCriteria: 'Works',
        phase: 'Phase 2: Core Build',
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Scope Creep', score: 45, summary: 'Moderate' },
      { axis: 'Technical Complexity', score: 45, summary: 'Moderate' },
      { axis: 'Security & Compliance', score: 45, summary: 'Moderate' },
      { axis: 'Timeline Feasibility', score: 45, summary: 'Moderate' },
    ],
    scopeRisks: [
      {
        id: 'risk-chg-1',
        title: 'Webhook retries',
        dimension: 'Technical Complexity',
        severity: 'Medium',
        likelihood: 'Medium',
        mitigation: 'Add dead-letter queue',
        evidenceQuote: 'Accepted scope change (chg-1): Add Stripe webhooks',
        evidenceVerified: true,
        evidenceStatus: 'verified_verbatim',
        status: 'pending',
      },
    ],
  };

  const grounded = groundBriefEvidence(legacyBrief, REG_SOURCE);
  assert.equal(grounded.confirmedRequirements[0].evidenceStatus, 'scope_change_derived');
  assert.equal(grounded.confirmedRequirements[0].evidenceVerified, false);
  assert.equal(grounded.scopeRisks[0].evidenceStatus, 'scope_change_derived');
  assert.equal(grounded.scopeRisks[0].evidenceVerified, false);

  const hydrated = hydrateLegacyBriefMetadata(legacyBrief, REG_SOURCE);
  assert.equal(hydrated.scopeRisks[0].evidenceStatus, 'scope_change_derived');
  assert.equal(hydrated.scopeRisks[0].evidenceVerified, false);
});

test('Integration — Multi-document attribution, demoted refs, highlighting, and SSR components', () => {
  const multiDocRaw = [
    '=== SOURCE DOCUMENT: Pasted Notes ===',
    'Patients should be able to register using their phone number or email.',
    '=== SOURCE DOCUMENT: architecture-rfp.pdf ===',
    'All customer audit logs must be retained for 7 years with immutable write-once storage.',
    '=== SOURCE DOCUMENT: security-addendum.docx ===',
    'Support automated weekly CSV export for finance reconciliation.',
  ].join('\n\n');

  assert.equal(
    findSourceDocumentForQuote(
      'audit logs must be retained for 7 years',
      multiDocRaw
    ),
    'architecture-rfp.pdf'
  );
  assert.equal(
    findSourceDocumentForQuote(
      'Patients can sign up with either an email address or their phone number.',
      multiDocRaw
    ),
    'Pasted Notes'
  );
  assert.equal(
    findSourceDocumentForQuote(
      'Patients should be able to register using their phone number or email on weekends.',
      multiDocRaw
    ),
    undefined
  );

  const baseBrief: AnalysisBrief = {
    projectTitle: 'FinOps Clinic',
    clientName: 'Acme Health',
    executiveSummary: 'Clinical intake & audit system.',
    projectObjectives: ['Ship Q3'],
    targetUsers: ['Patients', 'Finance Ops'],
    inScope: ['Registration', 'Audit Logs'],
    outOfScope: ['Mobile app'],
    readinessIndex: 72,
    readinessVerdict: 'Needs Clarification',
    readinessRationale: 'Solid base.',
    readinessBreakdown: { clarity: 75, completeness: 70, feasibility: 75, alignment: 70 },
    confirmedRequirements: [
      {
        id: 'req-1',
        reqCode: 'REQ-001',
        title: 'Patient registration',
        description: 'Register with phone or email.',
        category: 'Auth',
        priority: 'Must-Have',
        evidenceQuote:
          'Patients can sign up with either an email address or their phone number.',
        status: 'approved',
      },
      {
        id: 'req-2',
        reqCode: 'REQ-002',
        title: 'Blockchain ledger',
        description: 'Store hashes on Ethereum mainnet.',
        category: 'Crypto',
        priority: 'Must-Have',
        evidenceQuote: 'Deploy smart contracts on Ethereum mainnet for every invoice.',
        sourceDocument: 'architecture-rfp.pdf',
        status: 'pending',
      },
    ],
    ambiguousRequirements: [
      {
        id: 'amb-1',
        reqCode: 'REQ-003',
        title: 'CSV export timing',
        description: 'Weekly timing unspecified',
        ambiguityReason: 'Day of week unspecified',
        suggestedInterpretation: 'Run Sunday midnight UTC',
        evidenceQuote: 'Support automated weekly CSV export for finance reconciliation.',
        status: 'pending',
      },
    ],
    missingRequirements: [
      {
        id: 'req-2',
        reqCode: 'REQ-004',
        title: 'Existing collision ID item',
        description: 'Colliding ID test',
        rationale: 'Tests safe reference migration',
        impact: 'Medium',
        category: 'Ops',
        status: 'pending',
      },
    ],
    prioritisedQuestions: [
      {
        id: 'q-1',
        question: 'Which blockchain?',
        priority: 'P0',
        targetStakeholder: 'CTO',
        context: 'Clarify',
        relatedRequirementIds: ['req-2'],
        status: 'pending',
      },
    ],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Crypto module',
        description: 'Ledger',
        acceptanceCriteria: 'Works',
        phase: 'Phase 2: Core Build',
        relatedRequirementIds: ['req-2'],
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Scope Creep', score: 40, summary: 'Moderate' },
      { axis: 'Technical Complexity', score: 55, summary: 'Moderate' },
      { axis: 'Security & Compliance', score: 65, summary: 'High' },
      { axis: 'Timeline Feasibility', score: 45, summary: 'Moderate' },
    ],
    scopeRisks: [
      {
        id: 'risk-1',
        title: 'Ethereum fees',
        dimension: 'Technical Complexity',
        severity: 'High',
        likelihood: 'Medium',
        mitigation: 'Avoid mainnet',
        evidenceQuote: 'Accepted scope change (chg-9): Fee cap',
        relatedRequirementIds: ['req-2'],
        status: 'pending',
      },
    ],
    conflicts: [
      {
        id: 'conf-1',
        title: 'Ledger vs Storage',
        statementA: 'Internal immutable logs',
        quoteA:
          'All customer audit logs must be retained for 7 years with immutable write-once storage.',
        statementB: 'Public chain',
        quoteB: 'Deploy smart contracts on Ethereum mainnet for every invoice.',
        explanation: 'Contradicts internal log requirement',
        severity: 'High',
        coexistencePossible: false,
        relatedRequirementIds: ['req-1', 'req-2'],
        suggestedQuestion: 'Private or public?',
        resolutionStatus: 'unresolved',
      },
    ],
    dependencies: [
      {
        id: 'dep-1',
        sourceId: 'req-2',
        targetId: 'req-1',
        relationType: 'requires',
        reason: 'Needs registration',
      },
    ],
    testCases: [
      {
        id: 'tc-1',
        testCaseCode: 'TEST-001',
        relatedReqId: 'req-2',
        relatedReqCode: 'REQ-002',
        title: 'Verify ledger',
        preconditions: 'Auth',
        acceptanceCriteria: ['Works'],
        steps: ['Run'],
        expectedResult: 'Pass',
        priority: 'Must-Have',
        status: 'pending',
        aiGenerated: true,
        executionStatus: 'not_executed',
      },
    ],
    documents: [],
    changeProposals: [],
    suggestions: [],
  };

  const validated = validateAnalysisBrief(baseBrief);
  assert.equal(validated.success, true);
  if (!validated.success) return;

  const grounded = groundBriefEvidence(validated.data, multiDocRaw);
  assert.equal(grounded.confirmedRequirements[0].evidenceStatus, 'paraphrase_matched');
  assert.equal(grounded.confirmedRequirements[0].sourceDocument, 'Pasted Notes');

  // Collision-safe demotion & reference migration
  assert.ok(
    grounded.missingRequirements.some((m) => m.id === 'miss-unverified-req-2')
  );
  assert.ok(
    grounded.conflicts?.[0].relatedRequirementIds.includes('miss-unverified-req-2')
  );
  assert.equal(grounded.dependencies?.[0].sourceId, 'miss-unverified-req-2');
  assert.equal(grounded.testCases?.[0].relatedReqId, 'miss-unverified-req-2');
  assert.equal(
    grounded.prioritisedQuestions[0].relatedRequirementIds?.[0],
    'miss-unverified-req-2'
  );
  assert.equal(
    grounded.functionalDeliverables[0].relatedRequirementIds?.[0],
    'miss-unverified-req-2'
  );
  assert.equal(
    grounded.scopeRisks[0].relatedRequirementIds?.[0],
    'miss-unverified-req-2'
  );

  // Multi-document recovery without duplication
  const extracted = extractSourceDocumentSections(multiDocRaw);
  assert.equal(extracted.docSections.length, 2);
  assert.equal(grounded.documents?.length, 2);
  assert.equal(
    reconstructDocumentsFromRawInput(multiDocRaw, grounded.documents).length,
    2
  );
  assert.equal(getNextReqCode(grounded, 0), 'REQ-005');

  const project: ClarivoProject = {
    id: 'proj-1',
    rawInput: multiDocRaw,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    brief: grounded,
  };

  const workspaceHtml = renderToStaticMarkup(
    React.createElement(BriefWorkspace, {
      project,
      initialTab: 'requirements',
      onUpdateBrief: () => {},
      onBackToDashboard: () => {},
      onReanalyzeSource: () => {},
    })
  );
  assert.ok(workspaceHtml.includes('Paraphrase Matched'));
  assert.ok(workspaceHtml.includes('Unverified · Human Review'));

  const radarHtml = renderToStaticMarkup(
    React.createElement(ScopeRiskRadar, {
      dimensions: grounded.riskRadar,
      risks: grounded.scopeRisks,
      rawInput: multiDocRaw,
      onUpdateRisk: () => {},
      onAddRisk: () => {},
      onInspectEvidence: () => {},
    })
  );
  assert.ok(radarHtml.includes('Scope Change Derived'));

  const traceHtml = renderToStaticMarkup(
    React.createElement(TraceabilityPanel, {
      brief: grounded,
      onInspectEvidence: () => {},
      onNavigateTab: () => {},
    })
  );
  assert.ok(traceHtml.includes('Check Source') && traceHtml.includes('REQ-002'));

  const conflictsHtml = renderToStaticMarkup(
    React.createElement(ConflictsPanel, {
      rawInput: multiDocRaw,
      brief: grounded,
      onUpdateConflict: () => {},
      onReplaceConflicts: () => {},
      onRequestClarification: () => {},
      onInspectEvidence: () => {},
    })
  );
  assert.ok(conflictsHtml.includes('REQ-002: Blockchain ledger'));

  const intakeHtml = renderToStaticMarkup(
    React.createElement(IntakeView, {
      initialRawInput: multiDocRaw,
      initialTitleHint: 'FinOps Clinic',
      initialClientHint: 'Acme Health',
      initialDocuments: grounded.documents,
      isAnalyzing: false,
      errorMessage: null,
      onAnalyze: () => {},
      onCancel: () => {},
    })
  );
  assert.ok(intakeHtml.includes('architecture-rfp.pdf'));
  assert.ok(!intakeHtml.includes('=== SOURCE DOCUMENT: architecture-rfp.pdf ==='));

  const md = formatBriefAsMarkdown(project);
  assert.ok(md.includes('REQ-001') && md.includes('REQ-002'));
});

test('REQ-007 & Truncation Regression — Incomplete prefixes & mid-word fragments never receive Verified Verbatim', () => {
  const deliverySource = [
    '=== SOURCE DOCUMENT: logistics-spec.txt ===',
    'The platform should record delivery completion.',
    'The enterprise logistics platform should reliably record final delivery completion.',
    'The platform must record timestamps, and admins can export delivery logs.',
  ].join('\n\n');

  const truncatedDelivery = 'The platform should record delivery';
  const fullDelivery = 'The platform should record delivery completion.';

  // 1. Exact REQ-007 case: truncated sentence prefix must not pass verifyQuoteMatch
  assert.equal(verifyQuoteMatch(truncatedDelivery, deliverySource), 'none');
  assert.equal(verifyQuoteMatch(fullDelivery, deliverySource), 'verbatim');
  assert.equal(
    verifyQuoteMatch('The platform should record delivery completion', deliverySource),
    'verbatim'
  );

  // Complete independent clauses in compound sentences remain 'verbatim'
  assert.equal(
    verifyQuoteMatch('The platform must record timestamps', deliverySource),
    'verbatim'
  );
  assert.equal(
    verifyQuoteMatch('admins can export delivery logs.', deliverySource),
    'verbatim'
  );

  // Long 9-word sentence dropping final content word ("completion") must not sneak in via 85% paraphrase coverage
  assert.equal(
    verifyQuoteMatch(
      'The enterprise logistics platform should reliably record final delivery',
      deliverySource
    ),
    'none'
  );

  // 2. Highlight span never labels truncated prefix as 'verbatim', while full sentence is 'verbatim'
  const truncatedHighlight = findHighlightSpanInSource(deliverySource, truncatedDelivery);
  assert.ok(truncatedHighlight);
  assert.equal(truncatedHighlight.matchType, 'paraphrase');
  assert.notEqual(truncatedHighlight.matchType, 'verbatim');

  const fullHighlight = findHighlightSpanInSource(deliverySource, fullDelivery);
  assert.ok(fullHighlight);
  assert.equal(fullHighlight.matchType, 'verbatim');

  // 3. Mid-word truncations are rejected everywhere
  for (const midWord of [
    'The platform should record deliv',
    'latform should record delivery completion.',
  ]) {
    assert.equal(verifyQuoteMatch(midWord, deliverySource), 'none');
    assert.equal(findHighlightSpanInSource(deliverySource, midWord), null);
    assert.equal(findSourceDocumentForQuote(midWord, deliverySource), undefined);
  }

  // 4. Dropped alternative (verbatim prefix removing "or email") is rejected
  const droppedOrEmailVerbatim =
    'Patients should be able to register using their phone number';
  assert.equal(verifyQuoteMatch(droppedOrEmailVerbatim, REG_SOURCE), 'none');
  const droppedHighlight = findHighlightSpanInSource(REG_SOURCE, droppedOrEmailVerbatim);
  assert.ok(droppedHighlight);
  assert.equal(droppedHighlight.matchType, 'paraphrase');

  // 5. Grounded partial phrase retains multi-doc attribution & non-verbatim highlighting without getting 'verbatim'
  const multiDoc = [
    '=== SOURCE DOCUMENT: architecture-rfp.pdf ===',
    'All customer audit logs must be retained for 7 years with immutable write-once storage.',
  ].join('\n\n');
  assert.equal(
    verifyQuoteMatch('audit logs must be retained for 7 years', multiDoc),
    'none'
  );
  assert.equal(
    findSourceDocumentForQuote('audit logs must be retained for 7 years', multiDoc),
    'architecture-rfp.pdf'
  );
  const partialPhraseSpan = findHighlightSpanInSource(
    multiDoc,
    'audit logs must be retained for 7 years'
  );
  assert.ok(partialPhraseSpan);
  assert.equal(partialPhraseSpan.matchType, 'paraphrase');

  // 6. Manual evidence editing & re-verification upgrades/downgrades cleanly
  const downgradedEdit = evaluateEditedEvidence(truncatedDelivery, deliverySource, {
    kind: 'ambiguous',
    previousSourceDocument: 'logistics-spec.txt',
  });
  assert.equal(downgradedEdit.evidenceStatus, 'unverified_needs_review');
  assert.equal(downgradedEdit.evidenceVerified, false);
  assert.equal(downgradedEdit.interpretationConfidence, 'Low');

  const upgradedEdit = evaluateEditedEvidence(fullDelivery, deliverySource, {
    kind: 'ambiguous',
  });
  assert.equal(upgradedEdit.evidenceStatus, 'verified_verbatim');
  assert.equal(upgradedEdit.evidenceVerified, true);
  assert.equal(upgradedEdit.sourceDocument, 'logistics-spec.txt');

  // Badge renders Unverified for truncated REQ-007 edit, never Verified Verbatim
  const unverifiedBadgeHtml = renderToStaticMarkup(
    React.createElement(EvidenceBadges, {
      reqCode: 'REQ-007',
      classification: downgradedEdit.classification,
      evidenceStatus: downgradedEdit.evidenceStatus,
      evidenceVerified: downgradedEdit.evidenceVerified,
      interpretationConfidence: downgradedEdit.interpretationConfidence,
    })
  );
  assert.ok(unverifiedBadgeHtml.includes('Unverified · Human Review'));
  assert.ok(!unverifiedBadgeHtml.includes('Verified Verbatim'));

  // 7. Full groundBriefEvidence check across confirmed, ambiguous, risk, conflict, and constraint
  const briefWithTruncations: AnalysisBrief = {
    projectTitle: 'Delivery Tracking',
    clientName: 'LogiCo',
    executiveSummary: 'Delivery tracking brief.',
    projectObjectives: ['Record delivery completion'],
    targetUsers: ['Couriers', 'Admins'],
    inScope: ['Delivery completion', 'Audit logs'],
    outOfScope: [],
    readinessIndex: 70,
    readinessVerdict: 'Needs Clarification',
    readinessRationale: 'Testing truncated quotes.',
    readinessBreakdown: { clarity: 70, completeness: 70, feasibility: 70, alignment: 70 },
    confirmedRequirements: [
      {
        id: 'req-trunc',
        reqCode: 'REQ-001',
        title: 'Phone Registration Only',
        description: 'Register using phone number.',
        category: 'Auth',
        priority: 'Must-Have',
        evidenceQuote: droppedOrEmailVerbatim,
        status: 'pending',
      },
      {
        id: 'req-full',
        reqCode: 'REQ-002',
        title: 'Record Delivery Completion',
        description: 'Record delivery completion.',
        category: 'Logistics',
        priority: 'Must-Have',
        evidenceQuote: fullDelivery,
        status: 'pending',
      },
    ],
    ambiguousRequirements: [
      {
        id: 'amb-req-007',
        reqCode: 'REQ-007',
        title: 'Incomplete delivery recording sentence',
        description: 'Missing completion detail.',
        ambiguityReason: 'Truncated sentence fragment.',
        suggestedInterpretation: 'Record delivery completion event.',
        evidenceQuote: truncatedDelivery,
        status: 'pending',
      },
    ],
    missingRequirements: [],
    prioritisedQuestions: [],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Logistics MVP',
        description: 'Delivery completion logging.',
        acceptanceCriteria: 'Logs delivery completion.',
        phase: 'Phase 1: Foundation',
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Scope Creep', score: 40, summary: 'Low' },
      { axis: 'Technical Complexity', score: 40, summary: 'Low' },
      { axis: 'Security & Compliance', score: 40, summary: 'Low' },
      { axis: 'Timeline Feasibility', score: 40, summary: 'Low' },
    ],
    scopeRisks: [
      {
        id: 'risk-trunc',
        title: 'Truncated risk quote',
        dimension: 'Scope Creep',
        severity: 'Medium',
        likelihood: 'Medium',
        mitigation: 'Verify full source sentence.',
        evidenceQuote: truncatedDelivery,
        status: 'pending',
      },
    ],
    conflicts: [
      {
        id: 'conf-trunc',
        title: 'Truncated conflict quote',
        statementA: 'Record delivery',
        quoteA: truncatedDelivery,
        statementB: 'Export logs',
        quoteB: 'admins can export delivery logs.',
        explanation: 'Test conflict quote grounding.',
        severity: 'Low',
        coexistencePossible: true,
        relatedRequirementIds: [],
        suggestedQuestion: 'Confirm full delivery event scope.',
        resolutionStatus: 'unresolved',
      },
    ],
    constraints: [
      {
        id: 'con-trunc',
        category: 'Technical',
        statement: 'Truncated constraint',
        impact: 'Should not pass grounding.',
        evidenceQuote: truncatedDelivery,
      },
    ],
  };

  const combinedSource = `${REG_SOURCE}\n\n${deliverySource}`;
  const grounded = groundBriefEvidence(briefWithTruncations, combinedSource);

  // Truncated confirmed requirement is demoted to missing/unverified (never verified_verbatim)
  assert.equal(grounded.confirmedRequirements.length, 1);
  assert.equal(grounded.confirmedRequirements[0].id, 'req-full');
  assert.equal(grounded.confirmedRequirements[0].evidenceStatus, 'verified_verbatim');
  assert.equal(grounded.missingRequirements[0].id, 'req-trunc');
  assert.equal(
    grounded.missingRequirements[0].evidenceStatus,
    'unverified_needs_review'
  );
  assert.equal(grounded.missingRequirements[0].evidenceVerified, false);

  // Truncated ambiguous requirement (REQ-007) must NOT receive verified_verbatim
  assert.equal(
    grounded.ambiguousRequirements[0].evidenceStatus,
    'unverified_needs_review'
  );
  assert.equal(grounded.ambiguousRequirements[0].evidenceVerified, false);

  // Truncated risk, conflict quoteA, and constraint must NOT receive verified status
  assert.equal(grounded.scopeRisks[0].evidenceStatus, 'unverified_needs_review');
  assert.equal(grounded.scopeRisks[0].evidenceVerified, false);
  assert.equal(grounded.conflicts?.[0].quoteAVerified, false);
  assert.equal(grounded.conflicts?.[0].quoteBVerified, true);
  assert.equal(grounded.constraints?.length, 0);
});

