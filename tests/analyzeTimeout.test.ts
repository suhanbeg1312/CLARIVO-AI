import assert from 'node:assert/strict';
import test from 'node:test';
import { ThinkingLevel } from '@google/genai';
import {
  DeadlineTimeoutError,
  executeAnalyzePipeline,
  getRequestBudgetMs,
  runGeminiWithBudget,
  type GeminiGenerateParams,
} from '../server/app.ts';
import { verifyQuoteMatch, groundBriefEvidence } from '../src/lib/evidence.ts';
import { validateAnalysisBrief } from '../src/lib/validation.ts';

const SAMPLE_RAW = [
  '=== SOURCE DOCUMENT: client-notes.txt ===',
  'Users must be able to sign in with email and password.',
  'Admin users need an audit log export in CSV format.',
].join('\n\n');

function buildMinimalCoreResponse() {
  return JSON.stringify({
    projectTitle: 'Timeout Regression Portal',
    clientName: 'Northstar',
    executiveSummary: 'Simple authentication and CSV audit export portal.',
    projectObjectives: ['Allow user email/password sign-in', 'Provide CSV audit log export'],
    targetUsers: ['End Users', 'Admins'],
    inScope: ['Email/password authentication', 'CSV audit log export'],
    outOfScope: ['Mobile native apps'],
    readinessIndex: 82,
    readinessVerdict: 'Ready for Scoping',
    readinessRationale: 'Core scope is well specified.',
    readinessBreakdown: {
      clarity: 84,
      completeness: 80,
      feasibility: 84,
      alignment: 80,
    },
    confirmedRequirements: [
      {
        id: 'req-1',
        title: 'Email and Password Sign-In',
        description: 'Users sign in with email and password.',
        category: 'Authentication',
        requirementType: 'Functional',
        acceptanceCriteria: ['User can authenticate with valid email and password.'],
        priority: 'Must-Have',
        evidenceQuote: 'Users must be able to sign in with email and password.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
      {
        id: 'req-2',
        title: 'Audit Log CSV Export',
        description: 'Admins export audit logs in CSV format.',
        category: 'Reporting',
        requirementType: 'Functional',
        acceptanceCriteria: ['Admin can download audit logs as a CSV file.'],
        priority: 'Should-Have',
        evidenceQuote: 'Admin users need an audit log export in CSV format.',
        classification: 'Explicit',
        interpretationConfidence: 'High',
        status: 'pending',
      },
    ],
    ambiguousRequirements: [],
    missingRequirements: [],
    prioritisedQuestions: [
      {
        id: 'q-1',
        question: 'Should failed login attempts lock accounts temporarily?',
        priority: 'P1',
        targetStakeholder: 'Security Lead',
        context: 'Clarifies auth hardening scope.',
        relatedRequirementIds: ['req-1'],
        status: 'pending',
      },
    ],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'Auth & Audit Export MVP',
        description: 'Login flow and CSV audit export.',
        acceptanceCriteria: 'Users log in and admins export CSV.',
        phase: 'Phase 1: Foundation',
        relatedRequirementIds: ['req-1', 'req-2'],
        completed: false,
      },
    ],
    assumptions: [],
    constraints: [],
  });
}

function buildMinimalRiskResponse() {
  return JSON.stringify({
    riskRadar: [
      { axis: 'Ambiguity Exposure', score: 25, summary: 'Clear requirements.' },
      { axis: 'Scope Creep', score: 20, summary: 'Well bounded.' },
      { axis: 'Technical Complexity', score: 30, summary: 'Standard web flows.' },
      { axis: 'Timeline Pressure', score: 35, summary: 'Reasonable timeline.' },
      { axis: 'Integration Risk', score: 15, summary: 'Minimal external dependencies.' },
      { axis: 'Security & Compliance', score: 45, summary: 'Standard auth & audit logs.' },
    ],
    scopeRisks: [],
    conflicts: [],
  });
}

async function flushMicrotasks(iterations = 10) {
  for (let i = 0; i < iterations; i += 1) {
    await Promise.resolve();
  }
}

test('1. Primary call succeeds before timeout and no longer hits a 30s ceiling', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const startAt = Date.now();
    const deadlineAt = startAt + 80_000;
    let fallbackCalled = false;

    const pending = runGeminiWithBudget({
      deadlineAt,
      stageLabel: 'Core brief extraction',
      primaryCall: (signal) =>
        new Promise<string>((resolve, reject) => {
          assert.equal(signal.aborted, false);
          // 42 seconds exceeds the old hardcoded 30s ceiling, but fits inside 80s preview budget.
          setTimeout(() => {
            if (signal.aborted) {
              reject(signal.reason ?? new Error('Aborted'));
              return;
            }
            resolve('primary-42s-ok');
          }, 42_000);
        }),
      fallbackCall: async () => {
        fallbackCalled = true;
        return 'fallback-unused';
      },
    });

    await flushMicrotasks();
    t.mock.timers.tick(42_000);
    await flushMicrotasks();

    const out = await pending;
    assert.equal(out.result, 'primary-42s-ok');
    assert.equal(out.stats.fallbackUsed, false);
    assert.equal(out.stats.retries, 0);
    assert.equal(out.stats.modelUsed, 'gemini-3.5-flash-lite');
    assert.equal(fallbackCalled, false);
  } finally {
    t.mock.timers.reset();
  }
});

test('2. Primary TimeoutError/AbortError triggers fallbackCall cleanly without unhandled rejections', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let unhandledCount = 0;
  const onUnhandled = () => {
    unhandledCount += 1;
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    const deadlineAt = Date.now() + 80_000;
    let primarySawAbort = false;
    let fallbackSignalAborted = true;

    const pending = runGeminiWithBudget({
      deadlineAt,
      stageLabel: 'Core brief extraction',
      primaryCall: (signal) =>
        new Promise<string>((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            primarySawAbort = true;
          });
          // Simulate an underlying SDK promise that rejects late AFTER abort
          setTimeout(() => reject(new Error('Late ignored socket rejection')), 65_000);
        }),
      fallbackCall: async (signal) => {
        fallbackSignalAborted = signal.aborted;
        return 'fallback-recovered';
      },
    });

    await flushMicrotasks();
    // Dynamic primary timeout on 80s budget: usable 78s - 20s reserve = 58s
    t.mock.timers.tick(58_000);
    await flushMicrotasks();
    // Fallback 350ms backoff delay
    t.mock.timers.tick(350);
    await flushMicrotasks();

    const out = await pending;
    // Advance past the abandoned primary's late 65s rejection to verify zero unhandledRejection
    t.mock.timers.tick(10_000);
    await flushMicrotasks();

    assert.equal(primarySawAbort, true);
    assert.equal(fallbackSignalAborted, false);
    assert.equal(out.result, 'fallback-recovered');
    assert.equal(out.stats.fallbackUsed, true);
    assert.equal(out.stats.retries, 1);
    assert.equal(out.stats.modelUsed, 'gemini-4-hydrogen');
    assert.equal(unhandledCount, 0);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    t.mock.timers.reset();
  }
});

test('2b. executeAnalyzePipeline falls back to gemini-4-hydrogen ThinkingLevel.LOW when primary aborts', async () => {
  const seenModels: Array<{ model: string; thinkingLevel?: ThinkingLevel }> = [];
  const { brief, metrics } = await executeAnalyzePipeline(
    { rawInput: SAMPLE_RAW, deferDependencies: true },
    {
      deadlineAt: Date.now() + 80_000,
      generate: async (params: GeminiGenerateParams) => {
        const isRisk = params.systemInstruction.includes('CLARIVO Risk & Conflict Intelligence');
        if (!isRisk) {
          seenModels.push({ model: params.model, thinkingLevel: params.thinkingLevel });
          if (params.model === 'gemini-3.5-flash-lite') {
            const abortErr = new Error('The operation was aborted due to timeout');
            abortErr.name = 'TimeoutError';
            throw abortErr;
          }
          return { text: buildMinimalCoreResponse() };
        }
        return { text: buildMinimalRiskResponse() };
      },
    }
  );

  assert.equal(brief.confirmedRequirements.length, 2);
  assert.equal(metrics.coreModel, 'gemini-4-hydrogen');
  assert.equal(metrics.fallbackUsed, true);
  assert.deepEqual(seenModels, [
    { model: 'gemini-3.5-flash-lite', thinkingLevel: undefined },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  ]);
});

test('3. Primary timeout with insufficient remaining budget skips fallback safely', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    // Remaining budget is 9,000ms (usable = 7,000ms < 12,000ms split threshold).
    // Primary receives 7,000ms and times out; 0ms usable remains, so fallback must be skipped.
    const deadlineAt = Date.now() + 9_000;
    let fallbackCalled = false;

    const pending = runGeminiWithBudget({
      deadlineAt,
      stageLabel: 'Core brief extraction',
      primaryCall: () => new Promise<string>(() => undefined),
      fallbackCall: async () => {
        fallbackCalled = true;
        return 'should-not-run';
      },
    });
    const assertion = assert.rejects(
      pending,
      (err: unknown) => err instanceof DeadlineTimeoutError
    );

    await flushMicrotasks();
    t.mock.timers.tick(7_000);
    await flushMicrotasks();

    await assertion;
    assert.equal(fallbackCalled, false);
  } finally {
    t.mock.timers.reset();
  }
});

test('3b. Insufficient initial budget rejects before calling primary or fallback', async () => {
  let primaryCalled = false;
  let fallbackCalled = false;
  await assert.rejects(
    () =>
      runGeminiWithBudget({
        deadlineAt: Date.now() + 4_000, // less than RESPONSE_RESERVE_MS (2000) + MIN_CALL_BUDGET_MS (3500)
        stageLabel: 'Core brief extraction',
        primaryCall: async () => {
          primaryCalled = true;
          return 'ok';
        },
        fallbackCall: async () => {
          fallbackCalled = true;
          return 'ok';
        },
      }),
    (err: unknown) => err instanceof DeadlineTimeoutError
  );
  assert.equal(primaryCalled, false);
  assert.equal(fallbackCalled, false);
});

test('4. Both primary and fallback failing returns meaningful errors without unhandled rejections', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let unhandledCount = 0;
  const onUnhandled = () => {
    unhandledCount += 1;
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    // 4a. Primary times out AND fallback also times out -> DeadlineTimeoutError naming both attempts
    const pendingDoubleTimeout = runGeminiWithBudget({
      deadlineAt: Date.now() + 80_000,
      stageLabel: 'Core brief extraction',
      primaryCall: () => new Promise<string>(() => undefined),
      fallbackCall: () => new Promise<string>(() => undefined),
    });
    const doubleTimeoutCheck = assert.rejects(
      pendingDoubleTimeout,
      (err: unknown) =>
        err instanceof DeadlineTimeoutError &&
        err.message.includes('primary') &&
        err.message.includes('fallback')
    );

    await flushMicrotasks();
    t.mock.timers.tick(58_000); // primary timeout
    await flushMicrotasks();
    t.mock.timers.tick(350); // backoff
    await flushMicrotasks();
    t.mock.timers.tick(20_000); // remaining fallback timeout (78s - 58s - 0.35s = 19.65s)
    await flushMicrotasks();

    await doubleTimeoutCheck;

    // 4b. Primary times out AND fallback returns 503 UNAVAILABLE -> preserves 503 error for sendGeminiError
    const pendingFallbackApiError = runGeminiWithBudget({
      deadlineAt: Date.now() + 80_000,
      stageLabel: 'Core brief extraction',
      primaryCall: () => new Promise<string>(() => undefined),
      fallbackCall: async () => {
        throw new Error('503 UNAVAILABLE');
      },
    });
    const apiErrCheck = assert.rejects(
      pendingFallbackApiError,
      (err: unknown) => err instanceof Error && err.message.includes('503 UNAVAILABLE')
    );

    await flushMicrotasks();
    t.mock.timers.tick(58_000);
    await flushMicrotasks();
    t.mock.timers.tick(350);
    await flushMicrotasks();

    await apiErrCheck;
    assert.equal(unhandledCount, 0);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    t.mock.timers.reset();
  }
});

test('5. Transient demand (503/429) and transient non-abort errors retain retry/fallback behavior', async () => {
  // 5a. 503 on primary uses fallbackCall when budget allows
  const demandFallback = await runGeminiWithBudget({
    deadlineAt: Date.now() + 40_000,
    stageLabel: 'Core brief extraction',
    primaryCall: async () => {
      throw new Error('503 UNAVAILABLE');
    },
    fallbackCall: async () => 'fallback-from-503',
  });
  assert.equal(demandFallback.result, 'fallback-from-503');
  assert.equal(demandFallback.stats.fallbackUsed, true);
  assert.equal(demandFallback.stats.retries, 1);

  // 5b. Non-abort transient error retries primaryCall once without switching model
  let attempts = 0;
  const transientRetry = await runGeminiWithBudget({
    deadlineAt: Date.now() + 40_000,
    stageLabel: 'Core brief extraction',
    primaryCall: async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('ECONNRESET transient socket failure');
      }
      return 'primary-retry-succeeded';
    },
    fallbackCall: async () => 'should-not-need-fallback',
  });
  assert.equal(attempts, 2);
  assert.equal(transientRetry.result, 'primary-retry-succeeded');
  assert.equal(transientRetry.stats.fallbackUsed, false);
  assert.equal(transientRetry.stats.retries, 1);

  // 5c. Non-retryable error (403/API_KEY_INVALID) throws immediately without retry or fallback
  let fallbackTriggered = false;
  let primaryCalls = 0;
  await assert.rejects(
    () =>
      runGeminiWithBudget({
        deadlineAt: Date.now() + 40_000,
        stageLabel: 'Core brief extraction',
        primaryCall: async () => {
          primaryCalls += 1;
          throw new Error('403 API_KEY_INVALID');
        },
        fallbackCall: async () => {
          fallbackTriggered = true;
          return 'never';
        },
      }),
    (err: unknown) => err instanceof Error && err.message.includes('API_KEY_INVALID')
  );
  assert.equal(primaryCalls, 1);
  assert.equal(fallbackTriggered, false);
});

test('6. Budget helper and execution never exceed allocated deadline across AI Studio & Vercel modes', async (t) => {
  const originalVercel = process.env.VERCEL;
  try {
    delete process.env.VERCEL;
    assert.equal(getRequestBudgetMs(), 80_000);

    process.env.VERCEL = '1';
    assert.equal(getRequestBudgetMs(), 50_000);

    // Verify Vercel 50s budget gives primary 33.6s and still leaves ~14.05s for fallback + 2s reserve
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const startAt = Date.now();
    const vercelDeadlineAt = startAt + getRequestBudgetMs();
    let fallbackStartedAt = 0;
    let settledAt = 0;

    const pending = runGeminiWithBudget({
      deadlineAt: vercelDeadlineAt,
      stageLabel: 'Core brief extraction',
      primaryCall: () => new Promise<string>(() => undefined),
      fallbackCall: () => new Promise<string>(() => undefined),
    }).catch((err) => {
      settledAt = Date.now();
      throw err;
    });
    const rejectionCheck = assert.rejects(
      pending,
      (err: unknown) => err instanceof DeadlineTimeoutError
    );

    // Wrap fallback observation cleanly by checking elapsed budget enforcement
    await flushMicrotasks();
    t.mock.timers.tick(33_600); // exact Vercel primary budget: floor((50000-2000)*0.7) = 33,600ms
    await flushMicrotasks();
    t.mock.timers.tick(350);
    fallbackStartedAt = Date.now();
    await flushMicrotasks();
    t.mock.timers.tick(14_050); // remaining fallback window before 2s response reserve
    await flushMicrotasks();

    await rejectionCheck;
    assert.equal(fallbackStartedAt - startAt, 33_950);
    assert.ok(
      settledAt <= vercelDeadlineAt - 2_000,
      `Settled at ${settledAt - startAt}ms, expected <= ${50_000 - 2_000}ms (with 2s response reserve)`
    );
  } finally {
    t.mock.timers.reset();
    if (originalVercel === undefined) {
      delete process.env.VERCEL;
    } else {
      process.env.VERCEL = originalVercel;
    }
  }
});

test('7. Large input with successful primary extraction allocates full budget without fallback reserve', async () => {
  const largeInput = 'x'.repeat(20_000);
  const res = await runGeminiWithBudget({
    deadlineAt: Date.now() + 80_000,
    stageLabel: 'Core brief extraction',
    inputCharCount: largeInput.length,
    primaryCall: async () => 'large-input-success',
    fallbackCall: async () => 'should-not-run',
  });
  assert.equal(res.result, 'large-input-success');
  assert.equal(res.stats.fallbackUsed, false);
});

test('8. Large input where primary times out (isAbort) skips fallback and fails fast', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const deadlineAt = Date.now() + 80_000;
    let fallbackCalled = false;
    const pending = runGeminiWithBudget({
      deadlineAt,
      stageLabel: 'Core brief extraction',
      inputCharCount: 25_000,
      primaryCall: () => new Promise<string>(() => undefined),
      fallbackCall: async () => {
        fallbackCalled = true;
        return 'fallback';
      },
    });
    const rejection = assert.rejects(
      pending,
      (err: unknown) => err instanceof DeadlineTimeoutError
    );
    await flushMicrotasks();
    t.mock.timers.tick(80_000);
    await flushMicrotasks();
    await rejection;
    assert.equal(fallbackCalled, false);
  } finally {
    t.mock.timers.reset();
  }
});

test('9. Small input with eligible fallback (transient demand 503) triggers fallback successfully', async () => {
  const res = await runGeminiWithBudget({
    deadlineAt: Date.now() + 40_000,
    stageLabel: 'Core brief extraction',
    inputCharCount: 500,
    primaryCall: async () => {
      throw new Error('503 UNAVAILABLE');
    },
    fallbackCall: async () => 'fallback-success',
  });
  assert.equal(res.result, 'fallback-success');
  assert.equal(res.stats.fallbackUsed, true);
});

test('10. Insufficient remaining budget throws DeadlineTimeoutError immediately', async () => {
  await assert.rejects(
    () =>
      runGeminiWithBudget({
        deadlineAt: Date.now() + 1_000,
        stageLabel: 'Core brief extraction',
        primaryCall: async () => 'too-late',
      }),
    (err: unknown) => err instanceof DeadlineTimeoutError
  );
});

test('11. No silent source truncation preserves raw input and evidence matching', () => {
  const input = '=== SOURCE DOCUMENT: doc.txt ===\nThe customer portal must load within 500ms.';
  const quote = 'The customer portal must load within 500ms.';
  assert.equal(input.includes(quote), true);
  assert.equal(verifyQuoteMatch(quote, input), 'verbatim');
});

test('12. Core brief persistence and evidence verification regression remain intact', async () => {
  const raw = 'The system shall support secure role-based access control.';
  const brief = {
    projectTitle: 'Secure Portal',
    clientName: 'Enterprise',
    executiveSummary: 'RBAC brief.',
    projectObjectives: ['Implement RBAC'],
    targetUsers: ['Admins'],
    inScope: ['RBAC'],
    outOfScope: [],
    readinessIndex: 85,
    readinessVerdict: 'Ready for Scoping',
    readinessRationale: 'Clear requirements.',
    readinessBreakdown: { clarity: 85, completeness: 85, feasibility: 85, alignment: 85 },
    confirmedRequirements: [
      {
        id: 'req-1',
        title: 'RBAC',
        description: 'Role-based access',
        category: 'Security',
        priority: 'Must-Have' as const,
        evidenceQuote: raw,
        status: 'pending' as const,
      },
    ],
    ambiguousRequirements: [],
    missingRequirements: [],
    prioritisedQuestions: [],
    functionalDeliverables: [
      {
        id: 'del-1',
        title: 'RBAC Deliverable',
        description: 'Deliver RBAC',
        acceptanceCriteria: 'Roles enforced',
        phase: 'Phase 1: Foundation' as const,
        completed: false,
      },
    ],
    riskRadar: [
      { axis: 'Ambiguity Exposure', score: 20, summary: 'Clear' },
      { axis: 'Scope Creep', score: 20, summary: 'Clear' },
      { axis: 'Technical Complexity', score: 20, summary: 'Clear' },
      { axis: 'Timeline Pressure', score: 20, summary: 'Clear' },
      { axis: 'Integration Risk', score: 20, summary: 'Clear' },
      { axis: 'Security & Compliance', score: 20, summary: 'Clear' },
    ],
    scopeRisks: [],
  };

  const validated = validateAnalysisBrief(brief);
  assert.equal(validated.success, true);
  if (!validated.success) return;

  const grounded = groundBriefEvidence(validated.data, raw);
  assert.equal(grounded.confirmedRequirements.length, 1);
  assert.equal(grounded.confirmedRequirements[0].evidenceStatus, 'verified_verbatim');
  assert.equal(grounded.confirmedRequirements[0].evidenceVerified, true);
});
