import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { executeAnalyzePipeline } from '../server/app.ts';
import { BriefWorkspace } from '../src/components/BriefWorkspace.tsx';
import {
  groundBriefEvidence,
  hydrateLegacyBriefMetadata,
  inferNfrCategory,
  inferRequirementType,
  verifyQuoteMatch,
} from '../src/lib/evidence.ts';
import {
  createBriefPdfDocument,
  formatBriefAsMarkdown,
} from '../src/lib/exportBrief.ts';
import { isFirestoreAssumptionsConstraintsEnabled } from '../src/lib/firebase.ts';
import { validateAnalysisBrief } from '../src/lib/validation.ts';
import type { AnalysisBrief, ClarivoProject } from '../src/types/clarivo.ts';

const ALLOWED_BRIEF_KEYS = new Set([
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

const FOOD_DELIVERY_RAW_INPUT = [
  '=== SOURCE DOCUMENT: client-notes.txt ===',
  'Customers must be able to browse local restaurant menus, place food orders, and view basic order status updates.',
  'The web application should support Chrome, Safari, and mobile browsers.',
  'We expect about 10,000 registered users in the first year, and the checkout flow needs to feel fast.',
  'We have not decided yet on hosting infrastructure or which payment gateway to integrate.',
  'We also have not decided between live GPS tracking or periodic status updates for delivery drivers.',
  'Marketing automation and loyalty rewards are explicitly out of scope for MVP, and restaurant analytics may be proposed for Phase 2.',
].join('\n\n');

test('Classification keeps browser Compatibility strictly separate from Accessibility', () => {
  // Browser/device support without WCAG/screen-reader terms must NEVER be Accessibility
  assert.equal(
    inferRequirementType({
      category: 'Frontend',
      title: 'Cross-Browser Support',
      description: 'Support Chrome, Safari, and mobile browsers.',
    }),
    'Non-Functional'
  );
  assert.equal(
    inferNfrCategory({
      nfrCategory: 'Accessibility',
      category: 'Frontend',
      title: 'Browser Support',
      description: 'The web application must support Chrome, Safari, and mobile browsers.',
    }),
    'Compatibility'
  );
  assert.equal(
    inferNfrCategory({
      category: 'Frontend',
      title: 'Responsive Device Support',
      description: 'Works cleanly across iOS Safari and Android Chrome.',
    }),
    'Compatibility'
  );

  // Genuine WCAG/screen-reader/ARIA requirements remain Accessibility
  assert.equal(
    inferNfrCategory({
      nfrCategory: 'Accessibility',
      category: 'UX',
      title: 'WCAG 2.1 AA Compliance',
      description: 'Support keyboard navigation, ARIA labels, and screen readers.',
    }),
    'Accessibility'
  );
});

test('groundBriefEvidence enforces scope boundaries, demotes undecided confirmed items, and calibrates readiness', () => {
  const rawInput = FOOD_DELIVERY_RAW_INPUT;
  const candidate: AnalysisBrief = {
    projectTitle: 'BiteDash Food Delivery',
    clientName: 'BiteDash Co.',
    executiveSummary: 'Food ordering platform with restaurant menus and order status tracking.',
    projectObjectives: ['Launch restaurant menu browsing and checkout for MVP.'],
    targetUsers: ['Customers', 'Restaurants'],
    inScope: ['Restaurant menu browsing and food ordering'],
    outOfScope: [
      '[Explicitly Out of Scope] Marketing automation and loyalty rewards',
      '[Proposed Phase 2] Restaurant analytics dashboard',
      'Payment gateway integration (undecided)',
      'Hosting provider TBD',
    ],
    readinessIndex: 88,
    readinessVerdict: 'Ready for Scoping',
    readinessRationale: 'Most core ordering workflows are defined.',
    readinessBreakdown: {
      clarity: 84,
      completeness: 86,
      feasibility: 85,
      alignment: 82,
    },
    confirmedRequirements: [
      {
        id: 'req-1',
        title: 'Restaurant Menu & Ordering',
        description: 'Customers browse menus and place food orders with basic status updates.',
        category: 'Ordering',
        requirementType: 'Functional',
        acceptanceCriteria: ['Customers can select items from restaurant menus and submit orders.'],
        priority: 'Must-Have',
        evidenceQuote:
          'Customers must be able to browse local restaurant menus, place food orders, and view basic order status updates.',
        status: 'pending',
      },
      {
        id: 'req-2',
        title: 'Browser Compatibility',
        description: 'Support Chrome, Safari, and mobile browsers.',
        category: 'Compatibility',
        requirementType: 'Non-Functional',
        nfrCategory: 'Accessibility', // Intentional AI misclassification to test override
        acceptanceCriteria: ['Core ordering workflow renders in Chrome, Safari, and mobile browsers.'],
        priority: 'Must-Have',
        evidenceQuote: 'The web application should support Chrome, Safari, and mobile browsers.',
        status: 'pending',
      },
      {
        id: 'req-3',
        title: 'Live GPS vs Periodic Status',
        description: 'Select driver tracking mechanism.',
        category: 'Delivery',
        requirementType: 'Functional',
        acceptanceCriteria: ['Drivers share live GPS coordinates every 5 seconds.'],
        priority: 'Must-Have',
        evidenceQuote:
          'We also have not decided between live GPS tracking or periodic status updates for delivery drivers.',
        status: 'pending',
      },
    ],
    ambiguousRequirements: [
      {
        id: 'amb-1',
        title: 'Fast Checkout Latency',
        description: 'Checkout flow must feel fast.',
        requirementType: 'Non-Functional',
        nfrCategory: 'Performance',
        ambiguityReason: 'No concrete latency target specified.',
        suggestedInterpretation: 'Confirm target checkout API response budget.',
        evidenceQuote:
          'We expect about 10,000 registered users in the first year, and the checkout flow needs to feel fast.',
        status: 'pending',
      },
    ],
    missingRequirements: [
      {
        id: 'miss-1',
        title: 'Hosting & Infrastructure Selection',
        description: 'Cloud hosting provider and environment topology remain unconfirmed.',
        rationale: 'Required before deployment architecture and cost estimation.',
        impact: 'High',
        category: 'Infrastructure',
        requirementType: 'Constraint',
        status: 'pending',
      },
      {
        id: 'miss-2',
        title: 'Payment Gateway Provider & Settlement Flow',
        description: 'Payment processor selection and PCI scope boundaries are undecided.',
        rationale: 'Checkout cannot be scoped without selecting a payment provider.',
        impact: 'High',
        category: 'Payments',
        requirementType: 'Constraint',
        status: 'pending',
      },
    ],
    prioritisedQuestions: [
      {
        id: 'q-1',
        question: 'Will driver tracking use live GPS or periodic status updates?',
        priority: 'P0',
        targetStakeholder: 'Product Owner',
        context: 'Client has not decided between both options.',
        relatedRequirementIds: ['req-3'],
        status: 'pending',
      },
    ],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Ordering MVP',
        description: 'Menu browsing and order submission.',
        acceptanceCriteria: 'Orders created cleanly.',
        phase: 'Phase 1: Foundation',
        relatedRequirementIds: ['req-1'],
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Ambiguity Exposure', score: 75, summary: 'Payment, hosting, and tracking undecided.' },
      { axis: 'Scope Creep', score: 55, summary: 'Tracking mode could expand scope.' },
      { axis: 'Technical Complexity', score: 65, summary: 'Payment & tracking integration open.' },
      { axis: 'Timeline Pressure', score: 45, summary: 'No launch deadline stated.' },
      { axis: 'Integration Risk', score: 80, summary: 'Payment gateway not yet chosen.' },
      { axis: 'Security & Compliance', score: 65, summary: 'Payment handling needs vendor alignment.' },
    ],
    scopeRisks: [
      {
        id: 'risk-1',
        title: 'Unresolved tracking choice affects architecture',
        dimension: 'Scope Creep',
        severity: 'High',
        likelihood: 'High',
        mitigation: 'Source gap: tracking mode is undecided. Recommended mitigation: confirm option before sprint planning.',
        evidenceQuote:
          'We also have not decided between live GPS tracking or periodic status updates for delivery drivers.',
        relatedRequirementIds: [],
        status: 'pending',
      },
    ],
    conflicts: [],
    assumptions: [],
    constraints: [],
  };

  const grounded = groundBriefEvidence(candidate, rawInput);

  // Check Firestore rules key allowlist compatibility
  for (const key of Object.keys(grounded)) {
    assert.ok(ALLOWED_BRIEF_KEYS.has(key), `Unexpected brief key for Firestore rules: ${key}`);
  }

  // Undecided items must be stripped from outOfScope while preserving true exclusions & Phase 2 deferrals
  assert.deepEqual(grounded.outOfScope, [
    '[Explicitly Out of Scope] Marketing automation and loyalty rewards',
    '[Proposed Phase 2] Restaurant analytics dashboard',
  ]);

  // Compatibility override: Accessibility -> Compatibility
  const browserReq = grounded.confirmedRequirements.find((r) => r.id === 'req-2');
  assert.ok(browserReq);
  assert.equal(browserReq.requirementType, 'Non-Functional');
  assert.equal(browserReq.nfrCategory, 'Compatibility');

  // Undecided confirmed requirement ("have not decided between live GPS...") must be demoted to missingRequirements
  assert.equal(grounded.confirmedRequirements.some((r) => r.id === 'req-3'), false);
  const demotedTracking = grounded.missingRequirements.find((m) => m.id === 'req-3');
  assert.ok(demotedTracking);
  assert.equal(demotedTracking.classification, 'Missing');
  assert.equal((demotedTracking as { acceptanceCriteria?: string[] }).acceptanceCriteria, undefined);
  assert.equal(grounded.missingRequirements.length, 3);

  // Readiness must calibrate down from "Ready for Scoping" (88) when high-impact missing gaps exist
  assert.ok(grounded.readinessIndex < 80);
  assert.notEqual(grounded.readinessVerdict, 'Ready for Scoping');
  assert.ok(grounded.readinessBreakdown.completeness < 80);

  // Risk alignment recovers relationship to demoted missing requirement via exact quote alignment
  assert.deepEqual(grounded.scopeRisks[0].relatedRequirementIds, ['req-3']);

  // Verify UI and Markdown/PDF exports preserve all three scope buckets cleanly
  const project: ClarivoProject = {
    id: 'proj-food-1',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    rawInput,
    brief: grounded,
  };

  const markdown = formatBriefAsMarkdown(project);
  assert.ok(markdown.includes('**Confirmed In Scope:**'));
  assert.ok(markdown.includes('**Explicitly Out of Scope / Proposed Phase 2:**'));
  assert.ok(markdown.includes('**Unconfirmed / Requires Clarification:**'));
  assert.ok(markdown.includes('Non-Functional · Compatibility'));
  assert.ok(!markdown.includes('Non-Functional · Accessibility'));

  const pdfDoc = createBriefPdfDocument(project);
  assert.ok(pdfDoc.getNumberOfPages() >= 1);

  const html = renderToStaticMarkup(
    React.createElement(BriefWorkspace, {
      project,
      initialTab: 'overview',
      onUpdateBrief: () => undefined,
      onBackToDashboard: () => undefined,
      onReanalyzeSource: () => undefined,
    })
  );
  assert.ok(html.includes('Confirmed In Scope'));
  assert.ok(html.includes('Explicitly Out of Scope / Proposed Phase 2'));
  assert.ok(html.includes('Unconfirmed / Requires Clarification'));
});

test('executeAnalyzePipeline enforces Food Delivery prompt & schema guardrails without extra calls or fabricated vendors', async () => {
  const capturedCalls: Array<{ systemInstruction: string; schema: unknown }> = [];

  const mockCorePayload = {
    projectTitle: 'FoodFlow Marketplace',
    clientName: 'FoodFlow Inc.',
    executiveSummary: 'MVP food delivery web application supporting restaurant ordering and status tracking.',
    projectObjectives: [
      'Enable menu discovery and food ordering across desktop and mobile browsers.',
      'Clarify open infrastructure, payment gateway, and driver tracking decisions.',
    ],
    targetUsers: ['Customers', 'Restaurants', 'Delivery Drivers'],
    inScope: [
      'Restaurant menu browsing and food ordering',
      'Basic order status updates',
      'Chrome, Safari, and mobile browser compatibility',
    ],
    outOfScope: [
      '[Explicitly Out of Scope] Marketing automation and loyalty rewards',
      '[Proposed Phase 2] Restaurant analytics',
    ],
    readinessIndex: 66,
    readinessVerdict: 'Conditionally Ready',
    readinessRationale:
      'Core ordering scope is clear, but hosting, payment gateway, and driver tracking decisions remain unconfirmed.',
    readinessBreakdown: {
      clarity: 68,
      completeness: 58,
      feasibility: 74,
      alignment: 72,
    },
    confirmedRequirements: [
      {
        id: 'req-1',
        title: 'Menu Browsing & Food Ordering',
        description: 'Customers browse restaurant menus, place orders, and view order status updates.',
        category: 'Ordering',
        requirementType: 'Functional',
        acceptanceCriteria: [
          'Customer can browse restaurant menus and submit a food order.',
          'Customer can view order status updates for submitted orders.',
        ],
        priority: 'Must-Have',
        evidenceQuote:
          'Customers must be able to browse local restaurant menus, place food orders, and view basic order status updates.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'req-2',
        title: 'Browser & Mobile Web Compatibility',
        description: 'Application works across Chrome, Safari, and mobile browsers.',
        category: 'Compatibility',
        requirementType: 'Non-Functional',
        nfrCategory: 'Compatibility',
        acceptanceCriteria: [
          'Core customer ordering pages operate in current Chrome, Safari, and mobile browsers.',
        ],
        priority: 'Must-Have',
        evidenceQuote: 'The web application should support Chrome, Safari, and mobile browsers.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
    ],
    ambiguousRequirements: [
      {
        id: 'amb-1',
        title: 'Fast Checkout Performance Target',
        description: 'Checkout flow needs to feel fast for an expected 10,000 registered users.',
        requirementType: 'Non-Functional',
        nfrCategory: 'Performance',
        suggestedAcceptanceCriteria: [
          'Client to confirm expected peak concurrent users and target checkout latency.',
        ],
        ambiguityReason: '10,000 registered users is not concurrent load, and "fast" has no numeric SLA.',
        suggestedInterpretation: 'Define concurrent checkout load separately from registered user count.',
        evidenceQuote:
          'We expect about 10,000 registered users in the first year, and the checkout flow needs to feel fast.',
        classification: 'Inferred',
        interpretationConfidence: 'Medium',
        status: 'pending',
      },
    ],
    missingRequirements: [
      {
        id: 'miss-1',
        title: 'Hosting & Infrastructure Strategy',
        description: 'Target cloud/hosting environment and deployment regions are not decided.',
        rationale: 'Hosting choice impacts operational setup and infrastructure cost.',
        impact: 'High',
        category: 'Infrastructure',
        requirementType: 'Constraint',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'miss-2',
        title: 'Payment Gateway Integration',
        description: 'Payment processor and settlement methods have not been selected.',
        rationale: 'Required to scope checkout integration and compliance boundaries.',
        impact: 'High',
        category: 'Payments',
        requirementType: 'Constraint',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'miss-3',
        title: 'Driver Tracking Mode (Live GPS vs Periodic Status)',
        description: 'Decision between continuous GPS telemetry and periodic driver status updates is open.',
        rationale: 'Real-time GPS requires mapping/telemetry infrastructure distinct from status updates.',
        impact: 'High',
        category: 'Delivery Tracking',
        requirementType: 'Functional',
        interpretationConfidence: 'High',
        status: 'pending',
      },
    ],
    prioritisedQuestions: [
      {
        id: 'q-1',
        question: 'Which hosting environment and payment gateway are preferred?',
        priority: 'P0',
        targetStakeholder: 'CTO / Product Owner',
        context: 'Both infrastructure and payment selection are currently undecided.',
        relatedRequirementIds: ['miss-1', 'miss-2'],
        status: 'pending',
      },
      {
        id: 'q-2',
        question: 'Should MVP ship periodic driver status updates or live GPS tracking?',
        priority: 'P0',
        targetStakeholder: 'Product Owner',
        context: 'Client notes list both options as undecided.',
        relatedRequirementIds: ['miss-3'],
        status: 'pending',
      },
    ],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Customer Ordering & Status Portal',
        description: 'Menu browsing, order placement, and status visibility.',
        acceptanceCriteria: 'Supports Chrome, Safari, and mobile browsers.',
        phase: 'Phase 1: Foundation',
        relatedRequirementIds: ['req-1', 'req-2'],
        completed: false,
      },
    ],
    assumptions: [
      {
        id: 'asm-1',
        statement: 'Initial 10,000 registered users represents total accounts rather than peak concurrent checkout traffic.',
        basis: 'Source mentions 10,000 registered users in year one without concurrency metrics.',
        riskIfWrong: 'Underestimating peak concurrency during meal rushes could degrade checkout speed.',
        relatedRequirementIds: ['amb-1'],
        status: 'pending',
      },
    ],
    constraints: [],
  };

  const mockRiskPayload = {
    riskRadar: [
      { axis: 'Ambiguity Exposure', score: 78, summary: 'Source gap: hosting, payments, and tracking undecided.' },
      { axis: 'Scope Creep', score: 62, summary: 'Source gap: GPS option could expand MVP delivery scope.' },
      { axis: 'Technical Complexity', score: 64, summary: 'Source gap: undecided payment and tracking architecture.' },
      { axis: 'Timeline Pressure', score: 35, summary: 'Source gap: no target launch date specified.' },
      { axis: 'Integration Risk', score: 80, summary: 'Source gap: payment gateway remains unselected.' },
      { axis: 'Security & Compliance', score: 66, summary: 'Source gap: payment compliance depends on gateway choice.' },
    ],
    scopeRisks: [
      {
        id: 'risk-1',
        title: 'Undecided hosting and payment stack delays architecture lock',
        dimension: 'Integration Risk',
        severity: 'High',
        likelihood: 'High',
        mitigation: 'Source gap: hosting and payment provider are undecided. Recommended mitigation: finalize vendor choices in discovery.',
        evidenceQuote: 'We have not decided yet on hosting infrastructure or which payment gateway to integrate.',
        relatedRequirementIds: [],
        status: 'pending',
      },
    ],
    conflicts: [],
  };

  const result = await executeAnalyzePipeline(
    { rawInput: FOOD_DELIVERY_RAW_INPUT, deferDependencies: true },
    {
      generate: async ({ systemInstruction, responseSchema }) => {
        capturedCalls.push({ systemInstruction, schema: responseSchema });
        if (systemInstruction.includes('Risk & Conflict Intelligence')) {
          return { text: JSON.stringify(mockRiskPayload) };
        }
        return { text: JSON.stringify(mockCorePayload) };
      },
    }
  );

  // Parallel core + risk calls only when deferDependencies is true
  assert.equal(capturedCalls.length, 2);

  const coreCall = capturedCalls.find((c) => c.systemInstruction.includes('principal software solutions architect'));
  const riskCall = capturedCalls.find((c) => c.systemInstruction.includes('Risk & Conflict Intelligence'));
  assert.ok(coreCall && riskCall);

  // Verify Stabilization Audit rules are enforced in system instructions & schema
  assert.ok(coreCall.systemInstruction.includes('Keep Compatibility and Accessibility strictly separate'));
  assert.ok(coreCall.systemInstruction.includes('never fabricate AWS/GCP/Azure/Stripe/PayPal'));
  assert.ok(coreCall.systemInstruction.includes('registered users with concurrent users'));
  assert.ok(riskCall.systemInstruction.includes('Clearly distinguish observed client source facts from AI-recommended engineering mitigations'));

  const coreSchemaJson = JSON.stringify(coreCall.schema);
  assert.ok(coreSchemaJson.includes('"Compatibility"'));
  assert.ok(coreSchemaJson.includes('[Proposed Phase 2]'));

  // Validate brief output preserves REQ-001..REQ-00N sequential codes and zero fabricated vendors/SLAs
  const serialized = JSON.stringify(result.brief);
  for (const forbidden of ['AWS', 'Azure', 'GCP', 'Stripe', 'PayPal', 'PCI-DSS', 'HIPAA', '99.99%']) {
    assert.equal(serialized.includes(forbidden), false, `Must not fabricate ${forbidden}`);
  }
  assert.equal(result.brief.confirmedRequirements[0].reqCode, 'REQ-001');
  assert.equal(result.brief.confirmedRequirements[1].reqCode, 'REQ-002');
  assert.equal(result.brief.confirmedRequirements[1].nfrCategory, 'Compatibility');
  assert.equal(result.brief.missingRequirements.length, 3);
  assert.ok(result.brief.readinessIndex < 80);
});

test('REQ-007 truncated prefix guardrails, security feature gate, and legacy brief compatibility remain intact', () => {
  // REQ-007 regression check: shortened prefix is NOT verbatim
  assert.equal(
    verifyQuoteMatch(
      'The platform should record delivery',
      'The platform should record delivery completion.'
    ),
    'none'
  );

  // Security gate: Firestore assumptions/constraints flag remains disabled by default
  assert.equal(isFirestoreAssumptionsConstraintsEnabled(), false);

  // Verify .env.example does not enable the gated Firestore feature flag
  const envExample = fs.readFileSync('.env.example', 'utf8');
  assert.ok(envExample.includes('VITE_ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS'));
  assert.equal(
    /VITE_ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS\s*=\s*true/i.test(envExample),
    false
  );

  // Legacy brief without assumptions/constraints/nfrCategory still validates & hydrates
  const legacyBrief = {
    projectTitle: 'Legacy Storefront',
    clientName: 'Acme Retail',
    executiveSummary: 'Simple storefront brief.',
    projectObjectives: ['Launch storefront'],
    targetUsers: ['Shoppers'],
    inScope: ['Product catalog'],
    outOfScope: [],
    readinessIndex: 75,
    readinessVerdict: 'Needs Clarification',
    readinessRationale: 'Legacy brief.',
    readinessBreakdown: { clarity: 75, completeness: 75, feasibility: 75, alignment: 75 },
    confirmedRequirements: [
      {
        id: 'req-1',
        title: 'Browser Support',
        description: 'Support Chrome and Safari.',
        category: 'Compatibility',
        priority: 'Must-Have',
        evidenceQuote: 'Support Chrome and Safari.',
        status: 'pending',
      },
    ],
    ambiguousRequirements: [],
    missingRequirements: [],
    prioritisedQuestions: [],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Storefront UI',
        description: 'Catalog UI',
        acceptanceCriteria: 'Renders in Chrome and Safari',
        phase: 'Phase 1: Foundation',
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Ambiguity Exposure', score: 40, summary: 'Low' },
      { axis: 'Scope Creep', score: 40, summary: 'Low' },
      { axis: 'Technical Complexity', score: 40, summary: 'Low' },
      { axis: 'Timeline Pressure', score: 40, summary: 'Low' },
      { axis: 'Integration Risk', score: 40, summary: 'Low' },
      { axis: 'Security & Compliance', score: 40, summary: 'Low' },
    ],
    scopeRisks: [],
  };

  const validated = validateAnalysisBrief(legacyBrief);
  assert.equal(validated.success, true);
  if (!validated.success) return;

  const hydrated = hydrateLegacyBriefMetadata(validated.data, 'Support Chrome and Safari.');
  assert.equal(hydrated.confirmedRequirements[0].requirementType, 'Non-Functional');
  assert.equal(hydrated.confirmedRequirements[0].nfrCategory, 'Compatibility');
  assert.equal(hydrated.confirmedRequirements[0].evidenceStatus, 'verified_verbatim');
});
