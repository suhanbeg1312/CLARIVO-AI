import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { validateAnalysisBrief } from '../src/lib/validation.ts';
import type { AnalysisBrief } from '../src/types/clarivo.ts';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function buildValidBaseBrief(): AnalysisBrief {
  return {
    projectTitle: 'CareFlow Portal',
    clientName: 'Northstar Health',
    executiveSummary: 'Clinical intake and triage workflow.',
    projectObjectives: ['Digitize patient intake'],
    targetUsers: ['Patients', 'Nurses'],
    inScope: ['Patient registration'],
    outOfScope: ['Billing'],
    readinessIndex: 78,
    readinessVerdict: 'Ready for Discovery',
    readinessRationale: 'Core scope defined.',
    readinessBreakdown: {
      clarity: 80,
      completeness: 75,
      feasibility: 80,
      alignment: 77,
    },
    confirmedRequirements: [
      {
        id: 'req-1',
        reqCode: 'REQ-001',
        title: 'Patient Registration',
        description: 'Patients register via phone or email.',
        category: 'Auth',
        priority: 'Must-Have',
        evidenceQuote: 'Patients register via phone or email.',
        status: 'approved',
      },
    ],
    ambiguousRequirements: [],
    missingRequirements: [],
    prioritisedQuestions: [],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Registration MVP',
        description: 'Account creation and verification.',
        acceptanceCriteria: 'User creates account cleanly.',
        phase: 'Phase 1: Foundation',
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Scope Creep', score: 40, summary: 'Low' },
      { axis: 'Technical Complexity', score: 45, summary: 'Moderate' },
      { axis: 'Security & Compliance', score: 65, summary: 'High' },
      { axis: 'Timeline Feasibility', score: 50, summary: 'Moderate' },
    ],
    scopeRisks: [],
  };
}

test('Firestore rules preserve default-deny, verified ownership, immutability, and strict allowlists', () => {
  const rules = readRepoFile('firestore.rules');

  // Default deny catch-all
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);

  // Email-verified owner check
  assert.match(rules, /function isSignedIn\(\) \{\s*return request\.auth != null;\s*\}/);
  assert.match(
    rules,
    /function isVerifiedOwner\(userId\) \{[\s\S]*isSignedIn\(\)[\s\S]*request\.auth\.uid == userId[\s\S]*request\.auth\.token\.email_verified == true;/
  );

  // Project collection operations gated by isVerifiedOwner + list ownerId binding
  assert.match(rules, /allow get: if isValidId\(userId\) && isValidId\(projectId\) && isVerifiedOwner\(userId\);/);
  assert.match(rules, /allow list: if isValidId\(userId\) && isVerifiedOwner\(userId\) && resource\.data\.ownerId == request\.auth\.uid;/);
  assert.match(rules, /allow delete: if isValidId\(userId\) && isValidId\(projectId\) && isVerifiedOwner\(userId\);/);

  // Create & update timestamp + immutability + affectedKeys guards
  assert.match(rules, /incoming\(\)\.createdAt == request\.time[\s\S]*incoming\(\)\.updatedAt == request\.time;/);
  assert.match(rules, /incoming\(\)\.id == existing\(\)\.id[\s\S]*incoming\(\)\.ownerId == existing\(\)\.ownerId[\s\S]*incoming\(\)\.createdAt == existing\(\)\.createdAt[\s\S]*incoming\(\)\.updatedAt == request\.time/);
  assert.match(rules, /incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(/);

  // Strict brief allowlist includes assumptions & constraints ONLY in hasOnly (not hasAll)
  const hasAllMatch = /function isValidBriefMap\(brief\) \{[\s\S]*?brief\.keys\(\)\.hasAll\(\[([\s\S]*?)\]\)/.exec(rules);
  const hasOnlyMatch = /function isValidBriefMap\(brief\) \{[\s\S]*?brief\.keys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/.exec(rules);
  assert.ok(hasAllMatch, 'isValidBriefMap must define brief.keys().hasAll(...)');
  assert.ok(hasOnlyMatch, 'isValidBriefMap must define brief.keys().hasOnly(...)');

  assert.ok(!hasAllMatch[1].includes("'assumptions'"), 'assumptions must remain optional for legacy briefs');
  assert.ok(!hasAllMatch[1].includes("'constraints'"), 'constraints must remain optional for legacy briefs');
  assert.ok(hasOnlyMatch[1].includes("'assumptions'"), 'assumptions must be allowlisted in hasOnly');
  assert.ok(hasOnlyMatch[1].includes("'constraints'"), 'constraints must be allowlisted in hasOnly');

  // 60-item cap and structural element checks
  assert.match(rules, /brief\.assumptions is list && brief\.assumptions\.size\(\) <= 60[\s\S]*isValidAssumptionMap\(brief\.assumptions\[0\]\)/);
  assert.match(rules, /brief\.constraints is list && brief\.constraints\.size\(\) <= 60[\s\S]*isValidConstraintMap\(brief\.constraints\[0\]\)/);
  assert.match(rules, /function isValidAssumptionMap\(item\)/);
  assert.match(rules, /function isValidConstraintMap\(item\)/);
});

test('Firestore client serializer & blueprint enforce 60-item cap and omit empty optional arrays', () => {
  const firebaseTs = readRepoFile('src/lib/firebase.ts');
  const blueprint = JSON.parse(readRepoFile('firebase-blueprint.json')) as {
    entities?: { UserProject?: { properties?: { brief?: { description?: string } } } };
  };

  assert.match(firebaseTs, /ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS\s*=\s*readClientEnv\('VITE_ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS'\)\s*===\s*'true'/);
  assert.match(firebaseTs, /brief\.assumptions &&[\s\S]*brief\.assumptions\.length > 0[\s\S]*brief\.assumptions\.slice\(0, 60\)/);
  assert.match(firebaseTs, /brief\.constraints &&[\s\S]*brief\.constraints\.length > 0[\s\S]*brief\.constraints\.slice\(0, 60\)/);
  assert.match(firebaseTs, /stripUndefinedDeep\(sanitized\)/);

  const briefDesc = blueprint.entities?.UserProject?.properties?.brief?.description || '';
  assert.ok(briefDesc.includes('assumptions'));
  assert.ok(briefDesc.includes('constraints'));
});

test('Zod validation accepts legacy briefs and rejects malformed assumption and constraint records', () => {
  // 1. Legacy brief without assumptions or constraints
  const legacyResult = validateAnalysisBrief(buildValidBaseBrief());
  assert.equal(legacyResult.success, true);

  // 2. Malformed assumption (missing required fields, invalid status)
  const badAssumptionBrief = {
    ...buildValidBaseBrief(),
    assumptions: [
      {
        id: 'asm-1',
        statement: '',
        basis: 'Email',
        riskIfWrong: 'Rework',
        status: 'invalid_status',
      },
    ],
  };
  assert.equal(validateAnalysisBrief(badAssumptionBrief).success, false);

  // 3. Malformed constraint (missing impact, non-string category)
  const badConstraintBrief = {
    ...buildValidBaseBrief(),
    constraints: [
      {
        id: 'con-1',
        category: 123,
        statement: 'Fixed launch',
      },
    ],
  };
  assert.equal(validateAnalysisBrief(badConstraintBrief).success, false);

  // 4. Valid assumption & constraint payload conforms to strict key allowlist
  const validExtended = {
    ...buildValidBaseBrief(),
    assumptions: [
      {
        id: 'asm-1',
        statement: 'Single-region deployment is acceptable for launch.',
        basis: 'Domestic clinic pilot only.',
        riskIfWrong: 'Need multi-region replication.',
        relatedRequirementIds: ['req-1'],
        status: 'pending' as const,
      },
    ],
    constraints: [
      {
        id: 'con-1',
        category: 'Timeline',
        statement: 'MVP must launch by Q4 2026.',
        impact: 'Phase 2 features deferred.',
        evidenceQuote: 'MVP must launch by Q4 2026.',
        sourceDocument: 'rfp.pdf',
      },
    ],
  };
  const validResult = validateAnalysisBrief(validExtended);
  assert.equal(validResult.success, true);
});
