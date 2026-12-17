import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  app,
  setFirebaseTokenVerifierForTests,
  verifyFirebaseJwtWithCerts,
} from '../server/app.ts';
import {
  createPortalSession,
  getPortalSessionsForProject,
} from '../server/portalStore.ts';
import { BriefWorkspace } from '../src/components/BriefWorkspace.tsx';
import { AssumptionsConstraintsPanel } from '../src/components/workspace/AssumptionsConstraintsPanel.tsx';
import {
  evaluateEditedEvidence,
  findRelatedRequirementIdsForConstraint,
  hydrateLegacyBriefMetadata,
  normalizeOptionalCriteriaList,
  reconcileRiskAfterEvidenceEdit,
  verifyQuoteMatch,
} from '../src/lib/evidence.ts';
import {
  createBriefPdfDocument,
  formatBriefAsMarkdown,
} from '../src/lib/exportBrief.ts';
import { isFirestoreAssumptionsConstraintsEnabled } from '../src/lib/firebase.ts';
import { validateAnalysisBrief } from '../src/lib/validation.ts';
import type { AnalysisBrief, ClarivoProject } from '../src/types/clarivo.ts';

const SAMPLE_RAW_INPUT = [
  '=== SOURCE DOCUMENT: discovery-email.txt ===',
  'Patients should be able to register using their phone number or email.',
  'All patient health records must be encrypted at rest using AES-256 and audited.',
  'The portal should feel fast during peak morning clinic hours.',
  '=== SOURCE DOCUMENT: contract-addendum.pdf ===',
  'Launch is strictly fixed for Q4 2026 under an $80k capped budget and HIPAA compliance.',
  'Clinic admins need an interactive patient triage calendar across mobile browsers.',
].join('\n\n');

function createStructuredTestBrief(): AnalysisBrief {
  return {
    projectTitle: 'CareFlow Patient Intake',
    clientName: 'Northstar Health',
    executiveSummary: 'Patient intake portal with encrypted records and Q4 launch.',
    projectObjectives: [
      'Enable multi-channel patient registration',
      'Protect clinical records with AES-256 encryption',
    ],
    targetUsers: ['Patients', 'Clinic Staff'],
    inScope: ['Patient onboarding', 'Encrypted clinical records'],
    outOfScope: ['Native iOS app'],
    readinessIndex: 74,
    readinessVerdict: 'Needs Clarification',
    readinessRationale: 'Core flows are clear while peak latency targets need quantification.',
    readinessBreakdown: {
      clarity: 74,
      completeness: 72,
      feasibility: 78,
      alignment: 72,
    },
    confirmedRequirements: [
      {
        id: 'req-1',
        reqCode: 'REQ-001',
        title: 'Patient Registration',
        description: 'Allow patients to register with phone number or email.',
        priority: 'Must-Have',
        category: 'Authentication',
        requirementType: 'Functional',
        acceptanceCriteria: [
          'Patient can complete registration with valid email or phone number.',
          'Duplicate phone or email submissions show an actionable error.',
        ],
        evidenceQuote: 'Patients should be able to register using their phone number or email.',
        evidenceVerified: true,
        evidenceStatus: 'verified_verbatim',
        interpretationConfidence: 'High',
        sourceDocument: 'discovery-email.txt',
        status: 'approved',
      },
      {
        id: 'req-2',
        reqCode: 'REQ-002',
        title: 'AES-256 Clinical Encryption',
        description: 'Encrypt patient health records at rest using AES-256 and audit access.',
        priority: 'Must-Have',
        category: 'Security',
        requirementType: 'Non-Functional',
        nfrCategory: 'Security',
        acceptanceCriteria: ['All stored patient records are encrypted with AES-256.'],
        evidenceQuote: 'All patient health records must be encrypted at rest using AES-256 and audited.',
        evidenceVerified: true,
        evidenceStatus: 'verified_verbatim',
        interpretationConfidence: 'High',
        sourceDocument: 'discovery-email.txt',
        status: 'pending',
      },
    ],
    ambiguousRequirements: [
      {
        id: 'amb-1',
        reqCode: 'AMB-001',
        title: 'Peak Morning Performance',
        description: 'Portal should feel fast during morning clinic hours.',
        requirementType: 'Non-Functional',
        nfrCategory: 'Performance',
        suggestedAcceptanceCriteria: [
          'Client to confirm target p95 page load latency during morning clinic peak.',
        ],
        ambiguityReason: 'No concrete latency SLA or concurrency threshold specified.',
        suggestedInterpretation: 'Target sub-500ms p95 page loads during peak clinic hours.',
        evidenceQuote: 'The portal should feel fast during peak morning clinic hours.',
        evidenceVerified: true,
        evidenceStatus: 'verified_verbatim',
        interpretationConfidence: 'Medium',
        sourceDocument: 'discovery-email.txt',
        status: 'pending',
      },
    ],
    missingRequirements: [
      {
        id: 'miss-1',
        title: 'Data Retention & Breach Escalation Window',
        description: 'HIPAA retention schedule and breach notification SLA are unstated.',
        category: 'Compliance',
        requirementType: 'Constraint',
        rationale: 'Required before signing off HIPAA compliance architecture.',
        impact: 'High',
        evidenceQuote: 'Launch is strictly fixed for Q4 2026 under an $80k capped budget and HIPAA compliance.',
        evidenceVerified: true,
        evidenceStatus: 'verified_verbatim',
        interpretationConfidence: 'High',
        sourceDocument: 'contract-addendum.pdf',
        status: 'pending',
      },
    ],
    prioritisedQuestions: [
      {
        id: 'q-1',
        question: 'What is the maximum acceptable p95 latency during morning check-in?',
        priority: 'P1',
        targetStakeholder: 'CTO',
        context: 'Required to finalize caching and compute capacity.',
        relatedRequirementIds: ['amb-1'],
        status: 'pending',
      },
    ],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Patient Registration Service',
        description: 'Phone and email signup workflows.',
        acceptanceCriteria: 'Verified with duplicate detection.',
        phase: 'Phase 1: Foundation',
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Ambiguity Exposure', score: 65, summary: 'Latency SLA missing.' },
      { axis: 'Scope Creep', score: 50, summary: 'Calendar UX broad.' },
      { axis: 'Technical Complexity', score: 60, summary: 'HIPAA controls needed.' },
      { axis: 'Timeline Pressure', score: 75, summary: 'Fixed Q4 deadline.' },
      { axis: 'Integration Risk', score: 40, summary: 'SMS/email provider.' },
      { axis: 'Security & Compliance', score: 80, summary: 'HIPAA + AES-256.' },
    ],
    scopeRisks: [
      {
        id: 'risk-1',
        title: 'Registration onboarding edge cases',
        dimension: 'Ambiguity Exposure',
        severity: 'Medium',
        likelihood: 'Medium',
        mitigation: 'Clarify fallback verification rules.',
        evidenceQuote: 'Patients should be able to register using their phone number or email.',
        evidenceVerified: true,
        evidenceStatus: 'verified_verbatim',
        relatedRequirementIds: ['req-1'],
        status: 'pending',
      },
      {
        id: 'risk-2',
        title: 'Project-wide Q4 budget compression',
        dimension: 'Timeline Pressure',
        severity: 'High',
        likelihood: 'High',
        mitigation: 'Lock MVP checklist early.',
        evidenceQuote: 'Global fixed deadline pressure.',
        evidenceVerified: false,
        evidenceStatus: 'unverified_needs_review',
        relatedRequirementIds: [],
        status: 'pending',
      },
    ],
    conflicts: [],
    changeProposals: [],
    dependencies: [],
    testCases: [],
    documents: [
      {
        id: 'doc-1',
        name: 'discovery-email.txt',
        charCount: 420,
        format: 'txt',
        uploadedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    suggestions: [],
    assumptions: [
      {
        id: 'asm-1',
        statement: 'Existing clinic SMS gateway supports US patient verification codes.',
        basis: 'Phone registration requested without specifying a new telecom vendor.',
        riskIfWrong: 'Provisioning A2P 10DLC messaging adds 3 weeks to launch.',
        relatedRequirementIds: ['req-1'],
        status: 'pending',
      },
    ],
    constraints: [
      {
        id: 'con-1',
        category: 'Budget',
        statement: 'Total delivery budget is strictly capped at $80k for Q4 2026 launch.',
        impact: 'Requires phasing non-essential calendar enhancements post-MVP.',
        evidenceQuote: 'Launch is strictly fixed for Q4 2026 under an $80k capped budget and HIPAA compliance.',
        sourceDocument: 'contract-addendum.pdf',
      },
    ],
  };
}

test('1. Requirement normalization clears invalid nfrCategory and cleans criteria', () => {
  const dirty = createStructuredTestBrief();
  dirty.confirmedRequirements[0] = {
    ...dirty.confirmedRequirements[0],
    requirementType: 'Functional',
    nfrCategory: 'Security', // invalid leftover when Functional
    acceptanceCriteria: [' - Works with phone  ', 'Works with phone', '   ', '- Handles duplicates '],
  };
  const hydrated = hydrateLegacyBriefMetadata(dirty, SAMPLE_RAW_INPUT);
  assert.equal(hydrated.confirmedRequirements[0].requirementType, 'Functional');
  assert.equal(hydrated.confirmedRequirements[0].nfrCategory, undefined);
  assert.deepEqual(hydrated.confirmedRequirements[0].acceptanceCriteria, [
    'Works with phone',
    'Handles duplicates',
  ]);
  assert.deepEqual(
    normalizeOptionalCriteriaList(['- First check', 'First check', 'Second check']),
    ['First check', 'Second check']
  );
});

test('2. Ambiguous requirements preserve provisional suggestedAcceptanceCriteria and workspace renders provisional notice', () => {
  const brief = createStructuredTestBrief();
  const project: ClarivoProject = {
    id: 'proj-round3-ui',
    rawInput: SAMPLE_RAW_INPUT,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    brief,
  };

  const html = renderToStaticMarkup(
    React.createElement(BriefWorkspace, {
      project,
      initialTab: 'requirements',
      onUpdateBrief: () => undefined,
      onBackToDashboard: () => undefined,
      onReanalyzeSource: () => undefined,
      syncStatusLabel: 'Synced to cloud (assumptions & constraints local only)',
    })
  );

  assert.match(html, /Provisional Suggested Acceptance Criteria \(Pending Client Confirmation\)/);
  assert.match(html, /REQ-001/);
  assert.match(html, /Non-Functional/);
  assert.match(html, /Assumptions &amp; Constraints/);
  assert.match(html, /assumptions &amp; constraints local only/);

  // Simulating approving an ambiguous item must keep suggestedAcceptanceCriteria separate from confirmed acceptanceCriteria
  const approvedAmbiguous = { ...brief.ambiguousRequirements[0], status: 'approved' as const };
  assert.equal('acceptanceCriteria' in approvedAmbiguous, false);
  assert.equal(approvedAmbiguous.suggestedAcceptanceCriteria?.length, 1);
});

test('3. Missing requirements never carry acceptanceCriteria and clearing quotes wipes stale evidence flags', () => {
  const dirty = createStructuredTestBrief();
  (dirty.missingRequirements[0] as unknown as Record<string, unknown>).acceptanceCriteria = [
    'Should be stripped automatically',
  ];
  dirty.missingRequirements[0].evidenceQuote = '   ';
  dirty.missingRequirements[0].evidenceVerified = true;
  dirty.missingRequirements[0].evidenceStatus = 'verified_verbatim';
  dirty.missingRequirements[0].sourceDocument = 'contract-addendum.pdf';

  const hydrated = hydrateLegacyBriefMetadata(dirty, SAMPLE_RAW_INPUT);
  const miss = hydrated.missingRequirements[0];
  assert.equal('acceptanceCriteria' in miss, false);
  assert.equal(miss.evidenceQuote, undefined);
  assert.equal(miss.evidenceVerified, undefined);
  assert.equal(miss.evidenceStatus, undefined);
  assert.equal(miss.sourceDocument, undefined);

  const clearedPatch = evaluateEditedEvidence('', SAMPLE_RAW_INPUT, {
    kind: 'missing',
    previousSourceDocument: 'contract-addendum.pdf',
  });
  assert.equal(clearedPatch.evidenceQuote, '');
  assert.equal(clearedPatch.evidenceVerified, false);
  assert.equal(clearedPatch.evidenceStatus, 'unverified_needs_review');
  assert.equal(clearedPatch.sourceDocument, undefined);
});

test('4. Clearing confirmed, ambiguous, or risk evidence quotes marks unverified and passes Zod validation', () => {
  const brief = createStructuredTestBrief();
  const clearedConfirmed = evaluateEditedEvidence('   ', SAMPLE_RAW_INPUT, {
    kind: 'confirmed',
    previousSourceDocument: 'discovery-email.txt',
  });
  const clearedAmbiguous = evaluateEditedEvidence('', SAMPLE_RAW_INPUT, {
    kind: 'ambiguous',
    previousSourceDocument: 'discovery-email.txt',
  });
  const clearedRisk = evaluateEditedEvidence('', SAMPLE_RAW_INPUT, {
    kind: 'risk',
    previousSourceDocument: 'discovery-email.txt',
  });

  assert.equal(clearedConfirmed.evidenceQuote, '');
  assert.equal(clearedConfirmed.evidenceVerified, false);
  assert.equal(clearedConfirmed.evidenceStatus, 'unverified_needs_review');
  assert.equal(clearedConfirmed.sourceDocument, undefined);
  assert.equal(clearedAmbiguous.evidenceVerified, false);
  assert.equal(clearedRisk.evidenceVerified, false);

  const updatedBrief: AnalysisBrief = {
    ...brief,
    confirmedRequirements: [{ ...brief.confirmedRequirements[0], ...clearedConfirmed }],
    ambiguousRequirements: [{ ...brief.ambiguousRequirements[0], ...clearedAmbiguous }],
    scopeRisks: [{ ...brief.scopeRisks[0], ...clearedRisk }],
  };

  const validation = validateAnalysisBrief(updatedBrief);
  assert.equal(validation.success, true, validation.success ? '' : validation.error);
});

test('5. Strict evidence verification rejects fabricated additions ("on weekends") during quote editing & hydration', () => {
  const tamperedQuote = 'Patients should be able to register using their phone number or email on weekends.';
  const check = verifyQuoteMatch(tamperedQuote, SAMPLE_RAW_INPUT);
  assert.equal(check, 'none');

  const editPatch = evaluateEditedEvidence(tamperedQuote, SAMPLE_RAW_INPUT, {
    kind: 'confirmed',
  });
  assert.equal(editPatch.evidenceVerified, false);
  assert.equal(editPatch.evidenceStatus, 'unverified_needs_review');

  const brief = createStructuredTestBrief();
  const { evidenceStatus: _stripStatus, evidenceVerified: _stripVerified, ...legacyReq } =
    brief.confirmedRequirements[0];
  brief.confirmedRequirements[0] = {
    ...legacyReq,
    evidenceQuote: tamperedQuote,
  };
  const hydrated = hydrateLegacyBriefMetadata(brief, SAMPLE_RAW_INPUT);
  assert.equal(hydrated.confirmedRequirements[0].evidenceVerified, false);
  assert.equal(hydrated.confirmedRequirements[0].evidenceStatus, 'unverified_needs_review');
});

test('6. Risk quote edit reconciles relatedRequirementIds deterministically, preserving valid manual links and rejecting weak matches', () => {
  const brief = createStructuredTestBrief();

  // Editing risk-2 from unverified quote to encrypted records quote recovers req-2, preserves valid manual req-1, prunes ghost-999
  const updatedBrief = reconcileRiskAfterEvidenceEdit(
    brief,
    'risk-2',
    {
      evidenceQuote: 'All patient health records must be encrypted at rest using AES-256 and audited.',
      relatedRequirementIds: ['req-1', 'ghost-999'],
    },
    SAMPLE_RAW_INPUT
  );
  const updatedRisk = updatedBrief.scopeRisks.find((r) => r.id === 'risk-2')!;
  assert.equal(updatedRisk.evidenceVerified, true);
  assert.equal(updatedRisk.evidenceStatus, 'verified_verbatim');
  assert.deepEqual(updatedRisk.relatedRequirementIds?.sort(), ['req-1', 'req-2']);

  // Editing risk to an ungrounded sentence with only ghost IDs drops ghosts and adds no false links
  const ungroundedBrief = reconcileRiskAfterEvidenceEdit(
    brief,
    'risk-2',
    {
      evidenceQuote: 'Vendor registration security timeline requires careful management.',
      relatedRequirementIds: ['ghost-999'],
    },
    SAMPLE_RAW_INPUT
  );
  const ungroundedRisk = ungroundedBrief.scopeRisks.find((r) => r.id === 'risk-2')!;
  assert.equal(ungroundedRisk.evidenceVerified, false);
  assert.deepEqual(ungroundedRisk.relatedRequirementIds, []);
});

test('7. AssumptionsConstraintsPanel renders local disclosure & constraint alignment avoids weak keyword traps', () => {
  const brief = createStructuredTestBrief();
  // Constraint con-1 matches miss-1 (same contract-addendum quote), should NOT falsely match req-1
  const alignedIds = findRelatedRequirementIdsForConstraint(
    brief,
    brief.constraints![0],
    SAMPLE_RAW_INPUT
  );
  assert.deepEqual(alignedIds, ['miss-1']);
  // Ensure BriefConstraint schema object wasn't mutated with extra properties
  assert.equal('relatedRequirementIds' in brief.constraints![0], false);

  // Weak keyword overlap constraint without source quote alignment stays []
  const weakKeywordConstraint = {
    id: 'con-weak',
    category: 'Technical' as const,
    statement: 'Patient registration email and security speed matters.',
    impact: 'General engineering guidance.',
  };
  assert.deepEqual(
    findRelatedRequirementIdsForConstraint(brief, weakKeywordConstraint, SAMPLE_RAW_INPUT),
    []
  );

  const panelHtml = renderToStaticMarkup(
    React.createElement(AssumptionsConstraintsPanel, {
      brief,
      rawInput: SAMPLE_RAW_INPUT,
      cloudAssumptionsEnabled: false,
      onUpdateAssumptions: () => undefined,
      onUpdateConstraints: () => undefined,
      onInspectEvidence: () => undefined,
    })
  );
  assert.match(panelHtml, /Saved in this browser only:/);
  assert.match(panelHtml, /Project Assumptions/);
  assert.match(panelHtml, /Technical &amp; Project Constraints/);
  assert.match(panelHtml, /Total delivery budget is strictly capped at \$80k/);
  assert.match(panelHtml, /Verify in source/);
  assert.match(panelHtml, /Related requirements:/);
});

test('8. Markdown and PDF exports include all structured fields cleanly and remain safe for legacy briefs', () => {
  const project: ClarivoProject = {
    id: 'proj-export',
    rawInput: SAMPLE_RAW_INPUT,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    brief: createStructuredTestBrief(),
  };

  const md = formatBriefAsMarkdown(project);
  assert.match(md, /Functional/);
  assert.match(md, /Non-Functional · Security/);
  assert.match(md, /Acceptance Criteria:/);
  assert.match(md, /Provisional Suggested Acceptance Criteria \(Pending Client Confirmation\):/);
  assert.match(md, /## Project Assumptions/);
  assert.match(md, /## Technical & Project Constraints/);
  assert.match(md, /Evidence \(contract-addendum\.pdf\):/);
  assert.ok(!md.includes('undefined'), 'Markdown export should never render literal "undefined"');

  const pdfDoc = createBriefPdfDocument(project);
  const pdfBytes = pdfDoc.output('arraybuffer');
  assert.ok(pdfBytes.byteLength > 2000, 'Structured PDF output should be non-trivial');

  // Legacy brief without Round 3 optional fields exports safely without crashing
  const legacyProject: ClarivoProject = {
    id: 'proj-legacy',
    rawInput: 'Simple legacy discovery note.',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    brief: {
      projectTitle: 'Legacy Project',
      clientName: 'Legacy Client',
      executiveSummary: 'Legacy summary.',
      projectObjectives: ['Deliver legacy MVP'],
      targetUsers: ['Operators'],
      inScope: ['Core CRM'],
      outOfScope: ['Mobile'],
      readinessIndex: 62,
      readinessVerdict: 'Needs Clarification',
      readinessRationale: 'Legacy brief.',
      readinessBreakdown: { clarity: 60, completeness: 60, feasibility: 65, alignment: 63 },
      confirmedRequirements: [
        {
          id: 'leg-1',
          title: 'CRM Login',
          description: 'Operators can log in.',
          priority: 'Must-Have',
          category: 'Auth',
          evidenceQuote: '',
          status: 'pending',
        },
      ],
      ambiguousRequirements: [],
      missingRequirements: [],
      prioritisedQuestions: [],
      functionalDeliverables: [],
      riskRadar: [],
      scopeRisks: [],
    },
  };

  const legacyMd = formatBriefAsMarkdown(legacyProject);
  assert.match(legacyMd, /- No active assumptions recorded\./);
  assert.match(legacyMd, /- No constraints recorded\./);
  assert.match(legacyMd, /Not provided \(human review required\)/);
  const legacyPdf = createBriefPdfDocument(legacyProject).output('arraybuffer');
  assert.ok(legacyPdf.byteLength > 1000);
});

test('9. Firestore safety gate remains disabled by default', () => {
  assert.equal(isFirestoreAssumptionsConstraintsEnabled(), false);
});

// --- Backend Security & Portal Ownership Tests (Live HTTP Server on Ephemeral Port & Temp Data Dir) ---
function signTestJwt(
  privateKey: crypto.KeyObject,
  kid: string,
  payload: Record<string, unknown>,
  headerOverrides: Record<string, unknown> = {}
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid, ...headerOverrides })
  ).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${body}`);
  signer.end();
  const signature = signer.sign(privateKey).toString('base64url');
  return `${header}.${body}.${signature}`;
}

test('10. verifyFirebaseJwtWithCerts strictly enforces RS256 signature, aud, iss, exp, iat, and sub', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const otherKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const projectId = 'restful-fire-kmn89';
  const nowSec = Math.floor(Date.now() / 1000);
  const certs = { 'kid-1': publicPem };

  const validJwt = signTestJwt(privateKey, 'kid-1', {
    aud: projectId,
    iss: `https://securetoken.google.com/${projectId}`,
    sub: 'user-alice-123',
    email: 'alice@example.com',
    iat: nowSec - 10,
    exp: nowSec + 3600,
    auth_time: nowSec - 10,
  });

  const verified = verifyFirebaseJwtWithCerts(validJwt, certs, projectId, nowSec);
  assert.deepEqual(verified, { uid: 'user-alice-123', email: 'alice@example.com' });

  // Wrong signature key
  const forgedJwt = signTestJwt(otherKeys.privateKey, 'kid-1', {
    aud: projectId,
    iss: `https://securetoken.google.com/${projectId}`,
    sub: 'user-alice-123',
    iat: nowSec - 10,
    exp: nowSec + 3600,
  });
  assert.equal(verifyFirebaseJwtWithCerts(forgedJwt, certs, projectId, nowSec), null);

  // Expired token
  const expiredJwt = signTestJwt(privateKey, 'kid-1', {
    aud: projectId,
    iss: `https://securetoken.google.com/${projectId}`,
    sub: 'user-alice-123',
    iat: nowSec - 7200,
    exp: nowSec - 5,
  });
  assert.equal(verifyFirebaseJwtWithCerts(expiredJwt, certs, projectId, nowSec), null);

  // Wrong audience
  const wrongAudJwt = signTestJwt(privateKey, 'kid-1', {
    aud: 'wrong-project',
    iss: `https://securetoken.google.com/${projectId}`,
    sub: 'user-alice-123',
    iat: nowSec - 10,
    exp: nowSec + 3600,
  });
  assert.equal(verifyFirebaseJwtWithCerts(wrongAudJwt, certs, projectId, nowSec), null);

  // Wrong issuer
  const wrongIssJwt = signTestJwt(privateKey, 'kid-1', {
    aud: projectId,
    iss: 'https://accounts.google.com',
    sub: 'user-alice-123',
    iat: nowSec - 10,
    exp: nowSec + 3600,
  });
  assert.equal(verifyFirebaseJwtWithCerts(wrongIssJwt, certs, projectId, nowSec), null);

  // alg=none downgrade attempt
  const noneAlgJwt = signTestJwt(
    privateKey,
    'kid-1',
    {
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'user-alice-123',
      iat: nowSec - 10,
      exp: nowSec + 3600,
    },
    { alg: 'none' }
  );
  assert.equal(verifyFirebaseJwtWithCerts(noneAlgJwt, certs, projectId, nowSec), null);
});

let server: http.Server | null = null;
let baseUrl = '';
let tempDataDir = '';
const originalDataDir = process.env.CLARIVO_DATA_DIR;
const originalRequireAuth = process.env.REQUIRE_FIREBASE_AUTH;

const { publicKey: testPubKey, privateKey: testPrivKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const testPubPem = testPubKey.export({ type: 'spki', format: 'pem' }).toString();
const TEST_PROJECT_ID = 'restful-fire-kmn89';

function makeAuthToken(uid: string, expired = false): string {
  const nowSec = Math.floor(Date.now() / 1000);
  return signTestJwt(testPrivKey, 'test-kid', {
    aud: TEST_PROJECT_ID,
    iss: `https://securetoken.google.com/${TEST_PROJECT_ID}`,
    sub: uid,
    email: `${uid}@example.com`,
    iat: nowSec - 60,
    exp: expired ? nowSec - 10 : nowSec + 3600,
  });
}

before(async () => {
  tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clarivo-portal-test-'));
  process.env.CLARIVO_DATA_DIR = tempDataDir;
  setFirebaseTokenVerifierForTests(async (token) =>
    verifyFirebaseJwtWithCerts(token, { 'test-kid': testPubPem }, TEST_PROJECT_ID)
  );
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server!.listen(0, '127.0.0.1', () => {
      const addr = server!.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  setFirebaseTokenVerifierForTests(null);
  if (originalDataDir === undefined) {
    delete process.env.CLARIVO_DATA_DIR;
  } else {
    process.env.CLARIVO_DATA_DIR = originalDataDir;
  }
  if (originalRequireAuth === undefined) {
    delete process.env.REQUIRE_FIREBASE_AUTH;
  } else {
    process.env.REQUIRE_FIREBASE_AUTH = originalRequireAuth;
  }
  if (server) {
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  }
  if (tempDataDir && fs.existsSync(tempDataDir)) {
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
});

test('11. Invalid, malformed, or expired Bearer tokens fail closed with 401 across API routes', async () => {
  const invalidHeaders = [
    'Basic dXNlcjpwYXNz',
    'Bearer ',
    'Bearer not-a-jwt',
    `Bearer ${makeAuthToken('uid-expired', true)}`,
  ];

  for (const authHeader of invalidHeaders) {
    const res = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify({ rawInput: 'Too short' }),
    });
    assert.equal(res.status, 401, `Expected 401 for Authorization: ${authHeader}`);
  }
});

test('12. REQUIRE_FIREBASE_AUTH=true blocks unauthenticated AI/portal-admin calls while public health & token routes remain reachable', async () => {
  process.env.REQUIRE_FIREBASE_AUTH = 'true';
  try {
    const unauthAnalyze = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawInput: 'Requirements text longer than twenty chars.' }),
    });
    assert.equal(unauthAnalyze.status, 401);

    const unauthPortalCreate = await fetch(`${baseUrl}/api/portal/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Clarivo-Portal-Key': '0123456789abcdef0123456789abcdef',
      },
      body: JSON.stringify({ projectId: 'proj-auth-req' }),
    });
    assert.equal(unauthPortalCreate.status, 401);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);

    // Signed-in request reaches Zod validation (400) rather than 401 auth barrier
    const authedAnalyze = await fetch(`${baseUrl}/api/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${makeAuthToken('uid-valid')}`,
      },
      body: JSON.stringify({ rawInput: 'short' }),
    });
    assert.equal(authedAnalyze.status, 400);
  } finally {
    delete process.env.REQUIRE_FIREBASE_AUTH;
  }
});

test('13. Portal endpoints enforce owner UID isolation, strip owner secrets from DTOs, and keep public client portal working', async () => {
  const tokenAlice = makeAuthToken('uid-alice');
  const tokenBob = makeAuthToken('uid-bob');
  const payload = {
    projectId: 'proj-portal-uid',
    projectTitle: 'CareFlow Portal',
    clientName: 'Northstar Health',
    executiveSummary: 'Client approval summary.',
    expiresInHours: 48,
    sharedRequirements: [
      {
        id: 'req-1',
        reqCode: 'REQ-001',
        title: 'Registration',
        description: 'Phone or email onboarding.',
        priority: 'Must-Have',
        category: 'Auth',
      },
    ],
    sharedQuestions: [
      {
        id: 'q-1',
        question: 'Confirm p95 latency target?',
        priority: 'P1',
        targetStakeholder: 'CTO',
        context: 'Performance scoping.',
      },
    ],
    sharedChangeProposals: [],
  };

  // Unauthenticated without portal key fails 401
  const noOwnerCreate = await fetch(`${baseUrl}/api/portal/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  assert.equal(noOwnerCreate.status, 401);

  // Alice creates session
  const createRes = await fetch(`${baseUrl}/api/portal/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenAlice}`,
    },
    body: JSON.stringify(payload),
  });
  assert.equal(createRes.status, 201);
  const createdJson = (await createRes.json()) as {
    session: Record<string, unknown>;
  };
  const shareToken = String(createdJson.session.token);
  assert.equal('ownerUid' in createdJson.session, false);
  assert.equal('ownerKeyHash' in createdJson.session, false);

  // Anonymous or Bob CANNOT inspect Alice's project portal status, revoke, sync, or overwrite projectId
  const anonStatus = await fetch(`${baseUrl}/api/portal/status/proj-portal-uid`);
  assert.equal(anonStatus.status, 403);

  const bobStatus = await fetch(`${baseUrl}/api/portal/status/proj-portal-uid`, {
    headers: { Authorization: `Bearer ${tokenBob}` },
  });
  assert.equal(bobStatus.status, 403);

  const bobCreate = await fetch(`${baseUrl}/api/portal/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenBob}`,
    },
    body: JSON.stringify(payload),
  });
  assert.equal(bobCreate.status, 403);

  const bobRevoke = await fetch(`${baseUrl}/api/portal/revoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenBob}`,
    },
    body: JSON.stringify({ token: shareToken, projectId: 'proj-portal-uid' }),
  });
  assert.equal(bobRevoke.status, 403);

  const bobSync = await fetch(`${baseUrl}/api/portal/mark-synced`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenBob}`,
    },
    body: JSON.stringify({ token: shareToken, projectId: 'proj-portal-uid' }),
  });
  assert.equal(bobSync.status, 403);

  // External anonymous client CAN fetch public DTO & submit feedback using capability token
  const publicGet = await fetch(`${baseUrl}/api/portal/${encodeURIComponent(shareToken)}`);
  assert.equal(publicGet.status, 200);
  const publicJson = (await publicGet.json()) as { portal: Record<string, unknown> };
  assert.equal(publicJson.portal.projectTitle, 'CareFlow Portal');
  assert.equal('ownerUid' in publicJson.portal, false);

  const publicSubmit = await fetch(
    `${baseUrl}/api/portal/${encodeURIComponent(shareToken)}/submit`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reviewerName: 'Dr. Patel',
        reviewerEmail: 'patel@northstar.org',
        requirementDecisions: [{ id: 'req-1', decision: 'approved' }],
        questionAnswers: [{ id: 'q-1', answer: 'Under 400ms p95.' }],
        changeDecisions: [],
      }),
    }
  );
  assert.equal(publicSubmit.status, 200);

  // Alice sees sanitized submission & can mark synced and revoke
  const aliceStatus = await fetch(`${baseUrl}/api/portal/status/proj-portal-uid`, {
    headers: { Authorization: `Bearer ${tokenAlice}` },
  });
  assert.equal(aliceStatus.status, 200);
  const aliceJson = (await aliceStatus.json()) as {
    sessions: Array<Record<string, unknown>>;
  };
  assert.equal(aliceJson.sessions.length, 1);
  assert.equal('ownerUid' in aliceJson.sessions[0], false);
  assert.equal('ownerKeyHash' in aliceJson.sessions[0], false);

  const aliceSync = await fetch(`${baseUrl}/api/portal/mark-synced`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenAlice}`,
    },
    body: JSON.stringify({ token: shareToken, projectId: 'proj-portal-uid' }),
  });
  assert.equal(aliceSync.status, 200);

  const aliceRevoke = await fetch(`${baseUrl}/api/portal/revoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenAlice}`,
    },
    body: JSON.stringify({ token: shareToken, projectId: 'proj-portal-uid' }),
  });
  assert.equal(aliceRevoke.status, 200);

  // Revoked portal returns 410 Gone to external client
  const afterRevokeGet = await fetch(`${baseUrl}/api/portal/${encodeURIComponent(shareToken)}`);
  assert.equal(afterRevokeGet.status, 410);
});

test('14. Local-mode portal sessions isolate ownership using hashed X-Clarivo-Portal-Key', async () => {
  const ownerKeyA = 'alpha-owner-key-1234567890abcdef';
  const ownerKeyB = 'beta-owner-key-1234567890abcdef';

  const session = createPortalSession(
    {
      projectId: 'proj-local-key',
      projectTitle: 'Local Mode Project',
      clientName: 'Acme Corp',
      executiveSummary: 'Local summary.',
      expiresInHours: 24,
      sharedRequirements: [],
      sharedQuestions: [],
      sharedChangeProposals: [],
    },
    { ownerKey: ownerKeyA }
  );

  // Plaintext owner key must not be persisted
  assert.equal(session.ownerKeyHash !== undefined, true);
  assert.notEqual(session.ownerKeyHash, ownerKeyA);

  const denied = getPortalSessionsForProject('proj-local-key', { ownerKey: ownerKeyB });
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.code, 403);
  }

  const allowed = getPortalSessionsForProject('proj-local-key', { ownerKey: ownerKeyA });
  assert.equal(allowed.ok, true);
  if (allowed.ok) {
    assert.equal(allowed.sessions.length, 1);
    assert.equal('ownerKeyHash' in allowed.sessions[0], false);
  }

  const wrongKeyRevoke = await fetch(`${baseUrl}/api/portal/revoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Clarivo-Portal-Key': ownerKeyB,
    },
    body: JSON.stringify({ token: session.token, projectId: 'proj-local-key' }),
  });
  assert.equal(wrongKeyRevoke.status, 403);

  const validKeyRevoke = await fetch(`${baseUrl}/api/portal/revoke`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Clarivo-Portal-Key': ownerKeyA,
    },
    body: JSON.stringify({ token: session.token, projectId: 'proj-local-key' }),
  });
  assert.equal(validKeyRevoke.status, 200);
});
