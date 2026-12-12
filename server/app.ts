import 'dotenv/config';
import crypto from 'crypto';
import express, { type Response } from 'express';
import { performance } from 'perf_hooks';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { groundBriefEvidence, groundConflictsEvidence } from '../src/lib/evidence.ts';
import {
  AnalysisBriefSchema,
  BriefConflictSchema,
  GeneratedTestCaseSchema,
  RequirementDependencySchema,
  ScopeChangeProposalSchema,
  validateAnalysisBrief,
} from '../src/lib/validation.ts';
import {
  ClientPortalSubmissionSchema,
  createPortalSession,
  CreatePortalSessionSchema,
  getPortalSessionsForProject,
  getPublicPortalDto,
  markPortalSessionSynced,
  revokePortalSession,
  submitClientPortalFeedback,
} from './portalStore.ts';
import {
  ParseFilesRequestSchema,
  parseUploadedDocuments,
} from './documentParser.ts';

export const app = express();

const PRIMARY_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-4-hydrogen';

const jsonParser = express.json({ limit: '15mb' });
app.use((req, res, next) => {
  // Vercel serverless runtime pre-parses application/json request bodies onto req.body.
  if (req.body !== undefined && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    next();
    return;
  }
  if (req.readableEnded) {
    next();
    return;
  }
  jsonParser(req, res, next);
});

const AnalyzeRequestSchema = z.object({
  rawInput: z
    .string()
    .trim()
    .min(20, 'Please paste at least 20 characters of client context or project requirements.')
    .max(50000, 'Input exceeds the 50,000 character limit.'),
  projectTitleHint: z.string().trim().max(160).optional(),
  clientNameHint: z.string().trim().max(160).optional(),
  deferDependencies: z.boolean().optional(),
});

const ANALYSIS_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    projectTitle: {
      type: Type.STRING,
      description: 'Concise, executive project title.',
    },
    clientName: {
      type: Type.STRING,
      description: 'Client organization or stakeholder name inferred from text or hint.',
    },
    executiveSummary: {
      type: Type.STRING,
      description: '2-4 sentence executive synthesis of the project intent and business goal.',
    },
    projectObjectives: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3-5 clear, measurable business and product objectives derived from the client request.',
    },
    targetUsers: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Primary user personas or customer segments.',
    },
    inScope: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Explicitly included capabilities and boundaries.',
    },
    outOfScope: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Recommended exclusions or phase-2 items to prevent scope creep.',
    },
    readinessIndex: {
      type: Type.INTEGER,
      description: 'Project Readiness Index from 0 to 100 based on clarity, completeness, and scoping readiness.',
    },
    readinessVerdict: {
      type: Type.STRING,
      description: 'Short verdict label such as "Discovery Required", "Needs Clarification", "Conditionally Ready", or "Ready for Scoping".',
    },
    readinessRationale: {
      type: Type.STRING,
      description: 'Concise 2-sentence explanation justifying the Readiness Index score.',
    },
    readinessBreakdown: {
      type: Type.OBJECT,
      properties: {
        clarity: { type: Type.INTEGER, description: '0-100 clarity of stated goals and constraints.' },
        completeness: { type: Type.INTEGER, description: '0-100 coverage of essential technical and product areas.' },
        feasibility: { type: Type.INTEGER, description: '0-100 technical and timeline feasibility.' },
        alignment: { type: Type.INTEGER, description: '0-100 internal consistency across client statements.' },
      },
      required: ['clarity', 'completeness', 'feasibility', 'alignment'],
    },
    confirmedRequirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          category: { type: Type.STRING },
          priority: { type: Type.STRING, description: 'Must-Have, Should-Have, or Nice-to-Have' },
          evidenceQuote: { type: Type.STRING, description: 'Exact verbatim quote from the client text supporting this requirement.' },
          classification: { type: Type.STRING, description: 'Explicit if directly stated by the client, or Inferred if derived from context.' },
          interpretationConfidence: { type: Type.STRING, description: 'Model-estimated interpretation confidence: High, Medium, or Low.' },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'title', 'description', 'category', 'priority', 'evidenceQuote', 'classification', 'interpretationConfidence', 'status'],
      },
    },
    ambiguousRequirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          ambiguityReason: { type: Type.STRING },
          suggestedInterpretation: { type: Type.STRING },
          evidenceQuote: { type: Type.STRING, description: 'Exact verbatim quote containing the vague or conflicting wording.' },
          classification: { type: Type.STRING, description: 'Explicit or Inferred' },
          interpretationConfidence: { type: Type.STRING, description: 'High, Medium, or Low' },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'title', 'description', 'ambiguityReason', 'suggestedInterpretation', 'evidenceQuote', 'classification', 'interpretationConfidence', 'status'],
      },
    },
    missingRequirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          rationale: { type: Type.STRING },
          impact: { type: Type.STRING, description: 'High, Medium, or Low' },
          category: { type: Type.STRING },
          interpretationConfidence: { type: Type.STRING, description: 'High, Medium, or Low' },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'title', 'description', 'rationale', 'impact', 'category', 'interpretationConfidence', 'status'],
      },
    },
    prioritisedQuestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          question: { type: Type.STRING },
          priority: { type: Type.STRING, description: 'P0, P1, or P2' },
          targetStakeholder: { type: Type.STRING },
          context: { type: Type.STRING },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'question', 'priority', 'targetStakeholder', 'context', 'status'],
      },
    },
    functionalDeliverables: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          acceptanceCriteria: { type: Type.STRING },
          phase: {
            type: Type.STRING,
            description: 'Phase 1: Foundation, Phase 2: Core Build, or Phase 3: Launch',
          },
          completed: { type: Type.BOOLEAN },
        },
        required: ['id', 'title', 'description', 'acceptanceCriteria', 'phase', 'completed'],
      },
    },
    riskRadar: {
      type: Type.ARRAY,
      description: 'Exactly 6 risk dimensions for the Scope Risk Radar, each scored 0-100 where higher score means higher risk exposure.',
      items: {
        type: Type.OBJECT,
        properties: {
          axis: { type: Type.STRING },
          score: { type: Type.INTEGER },
          summary: { type: Type.STRING },
        },
        required: ['axis', 'score', 'summary'],
      },
    },
    scopeRisks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          dimension: { type: Type.STRING },
          severity: { type: Type.STRING, description: 'High, Medium, or Low' },
          likelihood: { type: Type.STRING, description: 'High, Medium, or Low' },
          mitigation: { type: Type.STRING },
          evidenceQuote: { type: Type.STRING },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'title', 'dimension', 'severity', 'likelihood', 'mitigation', 'evidenceQuote', 'status'],
      },
    },
    conflicts: {
      type: Type.ARRAY,
      description: 'Genuine contradictions or conflicting statements within the client input. Return empty array if no credible conflict exists.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          statementA: { type: Type.STRING },
          quoteA: { type: Type.STRING, description: 'Exact verbatim quote for statement A.' },
          statementB: { type: Type.STRING },
          quoteB: { type: Type.STRING, description: 'Exact verbatim quote for statement B.' },
          explanation: { type: Type.STRING },
          severity: { type: Type.STRING, description: 'Critical, High, Medium, or Low' },
          coexistencePossible: { type: Type.BOOLEAN, description: 'True if the two statements might coexist under role/condition separation rather than being strictly mutually exclusive.' },
          relatedRequirementIds: { type: Type.ARRAY, items: { type: Type.STRING } },
          suggestedQuestion: { type: Type.STRING },
          resolutionStatus: { type: Type.STRING, description: 'Always initialize as unresolved' },
        },
        required: [
          'id',
          'title',
          'statementA',
          'quoteA',
          'statementB',
          'quoteB',
          'explanation',
          'severity',
          'coexistencePossible',
          'relatedRequirementIds',
          'suggestedQuestion',
          'resolutionStatus',
        ],
      },
    },
    dependencies: {
      type: Type.ARRAY,
      description: 'Logical and technical dependencies between extracted requirements or key architectural components.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          sourceId: { type: Type.STRING, description: 'ID of the requirement or component that has this dependency.' },
          targetId: { type: Type.STRING, description: 'ID of another requirement or technical component ID (e.g., comp-auth, comp-payments).' },
          targetLabel: { type: Type.STRING, description: 'Human-readable label if targetId is a technical component rather than a requirement ID.' },
          relationType: { type: Type.STRING, description: 'requires, blocks, conflicts_with, or relates_to' },
          reason: { type: Type.STRING },
        },
        required: ['id', 'sourceId', 'targetId', 'relationType', 'reason'],
      },
    },
  },
  required: [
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
    'dependencies',
  ],
};

const CORE_ANALYSIS_KEYS = [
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
] as const;

const RISK_CONFLICT_KEYS = ['riskRadar', 'scopeRisks', 'conflicts'] as const;

const CORE_ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: Object.fromEntries(
    CORE_ANALYSIS_KEYS.map((key) => [key, ANALYSIS_RESPONSE_SCHEMA.properties[key]])
  ),
  required: [...CORE_ANALYSIS_KEYS],
};

const RISK_CONFLICT_SCHEMA = {
  type: Type.OBJECT,
  properties: Object.fromEntries(
    RISK_CONFLICT_KEYS.map((key) => [key, ANALYSIS_RESPONSE_SCHEMA.properties[key]])
  ),
  required: [...RISK_CONFLICT_KEYS],
};

class DeadlineTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeadlineTimeoutError';
  }
}

function getRequestBudgetMs(): number {
  return process.env.VERCEL ? 50_000 : 80_000;
}

function createRequestId(): string {
  return crypto.randomBytes(4).toString('hex');
}

function logTiming(route: string, metrics: Record<string, unknown>) {
  console.info('[CLARIVO timing]', JSON.stringify({ route, ...metrics }));
}

export function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export async function generateWithRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message : String(error);
      const isNonRetryable =
        msg.includes('API_KEY_INVALID') ||
        msg.includes('PERMISSION_DENIED') ||
        msg.includes('400') ||
        msg.includes('403') ||
        msg.includes('404');
      if (isNonRetryable || attempt === maxRetries) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 350 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

interface BudgetCallStats {
  retries: number;
  fallbackUsed: boolean;
  modelUsed: string;
}

async function runGeminiWithBudget<T>(options: {
  deadlineAt: number;
  stageLabel: string;
  primaryCall: (signal: AbortSignal) => Promise<T>;
  fallbackCall?: (signal: AbortSignal) => Promise<T>;
}): Promise<{ result: T; stats: BudgetCallStats }> {
  const { deadlineAt, stageLabel, primaryCall, fallbackCall } = options;
  const stats: BudgetCallStats = {
    retries: 0,
    fallbackUsed: false,
    modelUsed: PRIMARY_MODEL,
  };

  const remainingBeforePrimary = deadlineAt - Date.now();
  if (remainingBeforePrimary < 3_500) {
    throw new DeadlineTimeoutError(
      `Insufficient execution budget before ${stageLabel} (${Math.max(0, remainingBeforePrimary)}ms left).`
    );
  }

  const primaryTimeoutMs = Math.min(30_000, Math.max(3_500, remainingBeforePrimary - 1_500));

  try {
    const result = await primaryCall(AbortSignal.timeout(primaryTimeoutMs));
    return { result, stats };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isAbort =
      (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
      msg.includes('aborted') ||
      msg.includes('timeout');
    const isNonRetryable =
      msg.includes('API_KEY_INVALID') ||
      msg.includes('PERMISSION_DENIED') ||
      msg.includes('400') ||
      msg.includes('403') ||
      msg.includes('404');

    if (isNonRetryable) {
      throw err;
    }

    const remainingAfterFail = deadlineAt - Date.now();
    const isTransientDemand =
      msg.includes('503') ||
      msg.includes('UNAVAILABLE') ||
      msg.includes('429') ||
      msg.includes('RESOURCE_EXHAUSTED');

    if (isTransientDemand && fallbackCall && remainingAfterFail >= 16_000) {
      stats.retries += 1;
      stats.fallbackUsed = true;
      stats.modelUsed = FALLBACK_MODEL;
      await new Promise((resolve) => setTimeout(resolve, 350));
      const fallbackTimeoutMs = Math.min(28_000, Math.max(4_000, deadlineAt - Date.now() - 1_500));
      const result = await fallbackCall(AbortSignal.timeout(fallbackTimeoutMs));
      return { result, stats };
    }

    if (!isAbort && remainingAfterFail >= 10_000) {
      stats.retries += 1;
      await new Promise((resolve) => setTimeout(resolve, 350));
      const retryTimeoutMs = Math.min(24_000, Math.max(3_500, deadlineAt - Date.now() - 1_500));
      const result = await primaryCall(AbortSignal.timeout(retryTimeoutMs));
      return { result, stats };
    }

    if (isAbort) {
      throw new DeadlineTimeoutError(
        `${stageLabel} timed out after ${primaryTimeoutMs}ms waiting for Gemini.`
      );
    }
    throw err;
  }
}

function sendGeminiError(res: Response, err: unknown, contextLabel: string): { status: number; code: string } {
  const message = err instanceof Error ? err.message : 'Unexpected server error';
  const isTimeout =
    err instanceof DeadlineTimeoutError ||
    (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
    message.toLowerCase().includes('timeout');

  if (isTimeout) {
    res.status(504).json({
      code: 'ANALYSIS_TIMEOUT_BUDGET',
      error: `${contextLabel} exceeded the serverless execution time budget. Please retry or split very large documents.`,
    });
    return { status: 504, code: 'ANALYSIS_TIMEOUT_BUDGET' };
  }
  if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
    res.status(403).json({
      code: 'GEMINI_AUTH_ERROR',
      error: 'Gemini API key was rejected. Verify GEMINI_API_KEY in server environment variables.',
    });
    return { status: 403, code: 'GEMINI_AUTH_ERROR' };
  }
  if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
    res.status(429).json({
      code: 'RATE_LIMITED',
      error: 'Gemini API rate limit reached. Please wait a moment and try again.',
    });
    return { status: 429, code: 'RATE_LIMITED' };
  }
  if (message.includes('503') || message.includes('UNAVAILABLE')) {
    res.status(503).json({
      code: 'GEMINI_UNAVAILABLE',
      error: 'Gemini AI service is temporarily experiencing high demand. Please retry in a few seconds.',
    });
    return { status: 503, code: 'GEMINI_UNAVAILABLE' };
  }

  res.status(500).json({
    code: 'INTERNAL_ERROR',
    error: `${contextLabel} failed: ${message}`,
  });
  return { status: 500, code: 'INTERNAL_ERROR' };
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'clarivo-api',
    geminiConfigured: Boolean(getAiClient()),
    runtime: process.env.VERCEL ? 'vercel-serverless' : 'express-server',
    primaryModel: PRIMARY_MODEL,
    fallbackModel: FALLBACK_MODEL,
  });
});

app.post('/api/analyze', async (req, res) => {
  const reqId = createRequestId();
  const tReqStart = performance.now();
  const deadlineAt = Date.now() + getRequestBudgetMs();

  const parsedBody = AnalyzeRequestSchema.safeParse(req.body);
  if (!parsedBody.success) {
    logTiming('/api/analyze', {
      reqId,
      status: 400,
      code: 'VALIDATION_ERROR',
      totalMs: Math.round(performance.now() - tReqStart),
    });
    res.status(400).json({
      code: 'VALIDATION_ERROR',
      error: parsedBody.error.issues[0]?.message || 'Invalid request payload.',
    });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    logTiming('/api/analyze', {
      reqId,
      status: 503,
      code: 'MISSING_GEMINI_KEY',
      totalMs: Math.round(performance.now() - tReqStart),
    });
    res.status(503).json({
      code: 'MISSING_GEMINI_KEY',
      error:
        'Gemini API key is not configured on the server. Please set GEMINI_API_KEY in your environment variables.',
    });
    return;
  }

  const { rawInput, projectTitleHint, clientNameHint, deferDependencies = false } = parsedBody.data;

  const coreSystemInstruction = [
    'You are CLARIVO, a principal software solutions architect and requirement intelligence analyst.',
    'Transform raw client emails, Slack dumps, or specs into a rigorous, evidence-backed engineering & product brief.',
    'Conciseness & output discipline:',
    '- Keep every summary, description, rationale, ambiguityReason, suggestedInterpretation, and acceptanceCriteria crisp (1 concise sentence, <= 25 words).',
    '- Extract 4-7 confirmedRequirements (IDs req-1..req-N), 2-4 ambiguousRequirements (IDs amb-1..amb-N), 3-5 missingRequirements, 4-6 prioritisedQuestions (P0/P1/P2), and 3-4 functionalDeliverables across Phase 1: Foundation, Phase 2: Core Build, and Phase 3: Launch.',
    'Strict evidence rules:',
    '- Every confirmedRequirement and ambiguousRequirement MUST include an exact verbatim evidenceQuote copied directly from the client input.',
    '- Do NOT invent client promises. Omitted security, auth, NFRs, data migration, integrations, compliance, or edge cases belong in missingRequirements.',
    '- Ambiguous requirements highlight vague adjectives ("fast", "modern", "scalable", "AI-powered", "seamless", "soon") or unquantified metrics.',
    '- Include 3-5 measurable projectObjectives.',
    '- Set classification to "Explicit" or "Inferred", interpretationConfidence to "High", "Medium", or "Low", all status fields to "pending", and completed to false.',
    '- Calibrate readinessIndex (0-100) honestly.',
  ].join('\n');

  const riskConflictSystemInstruction = [
    'You are CLARIVO Risk & Conflict Intelligence.',
    'Analyze the client request to score scope risks and detect genuine contradictions.',
    'Rules:',
    '- Keep summaries, mitigations, and explanations concise (1 crisp sentence, <= 25 words).',
    '- riskRadar MUST contain exactly 6 axes: "Ambiguity Exposure", "Scope Creep", "Technical Complexity", "Timeline Pressure", "Integration Risk", and "Security & Compliance", each scored 0-100.',
    '- Extract 3-5 scopeRisks with exact verbatim evidenceQuote from the client input and status "pending".',
    '- Detect genuine contradictions or competing constraints in conflicts[] (cite exact verbatim quoteA and quoteB, set coexistencePossible appropriately, set resolutionStatus to "unresolved"). Return [] if no credible contradiction exists.',
  ].join('\n');

  const userPrompt = [
    projectTitleHint ? `Project Title Hint: ${projectTitleHint}` : null,
    clientNameHint ? `Client / Stakeholder Hint: ${clientNameHint}` : null,
    '--- BEGIN CLIENT REQUEST ---',
    rawInput,
    '--- END CLIENT REQUEST ---',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const tGeminiStart = performance.now();
    const [coreOutcome, riskOutcome] = await Promise.all([
      (async () => {
        const t0 = performance.now();
        const out = await runGeminiWithBudget({
          deadlineAt,
          stageLabel: 'Core brief extraction',
          primaryCall: (abortSignal) =>
            ai.models.generateContent({
              model: PRIMARY_MODEL,
              contents: userPrompt,
              config: {
                systemInstruction: coreSystemInstruction,
                responseMimeType: 'application/json',
                responseSchema: CORE_ANALYSIS_SCHEMA,
                abortSignal,
              },
            }),
          fallbackCall: (abortSignal) =>
            ai.models.generateContent({
              model: FALLBACK_MODEL,
              contents: userPrompt,
              config: {
                systemInstruction: coreSystemInstruction,
                responseMimeType: 'application/json',
                responseSchema: CORE_ANALYSIS_SCHEMA,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                abortSignal,
              },
            }),
        });
        return { ...out, elapsedMs: Math.round(performance.now() - t0) };
      })(),
      (async () => {
        const t0 = performance.now();
        const out = await runGeminiWithBudget({
          deadlineAt,
          stageLabel: 'Risk & conflict intelligence',
          primaryCall: (abortSignal) =>
            ai.models.generateContent({
              model: PRIMARY_MODEL,
              contents: userPrompt,
              config: {
                systemInstruction: riskConflictSystemInstruction,
                responseMimeType: 'application/json',
                responseSchema: RISK_CONFLICT_SCHEMA,
                abortSignal,
              },
            }),
          fallbackCall: (abortSignal) =>
            ai.models.generateContent({
              model: FALLBACK_MODEL,
              contents: userPrompt,
              config: {
                systemInstruction: riskConflictSystemInstruction,
                responseMimeType: 'application/json',
                responseSchema: RISK_CONFLICT_SCHEMA,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                abortSignal,
              },
            }),
        });
        return { ...out, elapsedMs: Math.round(performance.now() - t0) };
      })(),
    ]);
    const geminiParallelMs = Math.round(performance.now() - tGeminiStart);

    const coreText = (coreOutcome.result.text ?? '').trim();
    const riskText = (riskOutcome.result.text ?? '').trim();
    if (!coreText || !riskText) {
      logTiming('/api/analyze', {
        reqId,
        chars: rawInput.length,
        geminiParallelMs,
        status: 502,
        code: 'INVALID_AI_RESPONSE',
        totalMs: Math.round(performance.now() - tReqStart),
      });
      res.status(502).json({
        code: 'INVALID_AI_RESPONSE',
        error: 'Gemini returned an empty response. Please try analyzing again.',
      });
      return;
    }

    let coreJson: Record<string, unknown>;
    let riskJson: Record<string, unknown>;
    try {
      coreJson = JSON.parse(coreText) as Record<string, unknown>;
      riskJson = JSON.parse(riskText) as Record<string, unknown>;
    } catch {
      logTiming('/api/analyze', {
        reqId,
        chars: rawInput.length,
        geminiParallelMs,
        status: 502,
        code: 'INVALID_AI_RESPONSE',
        totalMs: Math.round(performance.now() - tReqStart),
      });
      res.status(502).json({
        code: 'INVALID_AI_RESPONSE',
        error: 'AI returned malformed JSON output. Please retry the analysis.',
      });
      return;
    }

    let dependenciesList: unknown[] = [];
    let geminiDepsMs = 0;
    let depsRetries = 0;

    if (!deferDependencies && deadlineAt - Date.now() >= 7_000) {
      const confirmedArr = Array.isArray(coreJson.confirmedRequirements)
        ? (coreJson.confirmedRequirements as { id?: string; title?: string; category?: string }[])
        : [];
      const ambiguousArr = Array.isArray(coreJson.ambiguousRequirements)
        ? (coreJson.ambiguousRequirements as { id?: string; title?: string }[])
        : [];
      const catalog = [
        ...confirmedArr.map((r) => `- ${r.id}: ${r.title} [${r.category || 'General'}]`),
        ...ambiguousArr.map((a) => `- ${a.id}: ${a.title} [Ambiguous]`),
      ].join('\n');

      if (catalog) {
        try {
          const tDep0 = performance.now();
          const depOutcome = await runGeminiWithBudget({
            deadlineAt,
            stageLabel: 'Dependency identification',
            primaryCall: (abortSignal) =>
              ai.models.generateContent({
                model: PRIMARY_MODEL,
                contents: `Requirements:\n${catalog}`,
                config: {
                  systemInstruction:
                    'Map 3-6 key directional dependencies using exact requirement IDs from the list for sourceId and either another requirement ID or component ID (e.g. comp-auth, comp-payments, comp-erp-sync with targetLabel). Keep reason to 1 crisp sentence.',
                  responseMimeType: 'application/json',
                  responseSchema: DEPENDENCIES_ONLY_SCHEMA,
                  abortSignal,
                },
              }),
          });
          geminiDepsMs = Math.round(performance.now() - tDep0);
          depsRetries = depOutcome.stats.retries;
          const depRaw = (depOutcome.result.text ?? '').trim();
          const depParsed = depRaw ? (JSON.parse(depRaw) as { dependencies?: unknown[] }) : null;
          if (Array.isArray(depParsed?.dependencies)) {
            dependenciesList = depParsed.dependencies;
          }
        } catch {
          // Non-fatal: Stage 3 / Dependencies panel can generate dependencies cleanly without failing core analysis.
          dependenciesList = [];
        }
      }
    }

    const mergedCandidate = {
      ...coreJson,
      ...riskJson,
      dependencies: dependenciesList,
    };

    const tValStart = performance.now();
    const validated = validateAnalysisBrief(mergedCandidate);
    const validateMs = Math.round(performance.now() - tValStart);
    if (!validated.success) {
      logTiming('/api/analyze', {
        reqId,
        chars: rawInput.length,
        geminiParallelMs,
        geminiDepsMs,
        validateMs,
        status: 502,
        code: 'INVALID_AI_RESPONSE',
        totalMs: Math.round(performance.now() - tReqStart),
      });
      res.status(502).json({
        code: 'INVALID_AI_RESPONSE',
        error: validated.error,
      });
      return;
    }

    const tGroundStart = performance.now();
    const groundedBrief = groundBriefEvidence(validated.data, rawInput);
    const groundMs = Math.round(performance.now() - tGroundStart);

    logTiming('/api/analyze', {
      reqId,
      chars: rawInput.length,
      deferDependencies,
      coreModel: coreOutcome.stats.modelUsed,
      riskModel: riskOutcome.stats.modelUsed,
      geminiCoreMs: coreOutcome.elapsedMs,
      geminiRiskMs: riskOutcome.elapsedMs,
      geminiParallelMs,
      geminiDepsMs,
      retries: coreOutcome.stats.retries + riskOutcome.stats.retries + depsRetries,
      fallbackUsed: coreOutcome.stats.fallbackUsed || riskOutcome.stats.fallbackUsed,
      validateMs,
      groundMs,
      totalMs: Math.round(performance.now() - tReqStart),
      status: 200,
    });

    res.json({ brief: groundedBrief });
  } catch (err) {
    const errInfo = sendGeminiError(res, err, 'Requirement analysis');
    logTiming('/api/analyze', {
      reqId,
      chars: rawInput.length,
      status: errInfo.status,
      code: errInfo.code,
      totalMs: Math.round(performance.now() - tReqStart),
    });
  }
});

const ConflictDetectRequestSchema = z.object({
  rawInput: z.string().trim().min(20).max(50000),
  brief: AnalysisBriefSchema,
});

const CONFLICTS_ONLY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    conflicts: ANALYSIS_RESPONSE_SCHEMA.properties.conflicts,
  },
  required: ['conflicts'],
};

app.post('/api/conflicts/detect', async (req, res) => {
  const parsedBody = ConflictDetectRequestSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: parsedBody.error.issues[0]?.message || 'Invalid conflict detection payload.',
    });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY.',
    });
    return;
  }

  const { rawInput, brief } = parsedBody.data;
  const reqCatalog = [
    ...brief.confirmedRequirements.map((r) => `${r.id} (${r.reqCode || r.id}): ${r.title} — "${r.evidenceQuote}"`),
    ...brief.ambiguousRequirements.map((r) => `${r.id} (${r.reqCode || r.id}): ${r.title} — "${r.evidenceQuote}"`),
  ].join('\n');

  const systemInstruction = [
    'You are CLARIVO Conflict Intelligence.',
    'Analyze the client request and extracted requirements to detect genuine contradictions or competing constraints (security vs open access, aggressive deadline vs heavy compliance/ERP scope, mutually exclusive UX rules).',
    'Rules:',
    '- Do NOT classify every difference as a contradiction. Distinguish genuine logical conflicts from requirements that can coexist under different roles or phases (set coexistencePossible accordingly).',
    '- quoteA and quoteB MUST be exact verbatim substrings copied from the original client input.',
    '- Include relatedRequirementIds referencing IDs from the provided requirement catalog.',
    '- Set resolutionStatus to "unresolved".',
  ].join('\n');

  const prompt = [
    `Project: ${brief.projectTitle} (${brief.clientName})`,
    'Extracted Requirements Catalog:',
    reqCatalog || 'None',
    '--- BEGIN ORIGINAL CLIENT INPUT ---',
    rawInput,
    '--- END ORIGINAL CLIENT INPUT ---',
  ].join('\n');

  const deadlineAt = Date.now() + getRequestBudgetMs();
  const tStart = performance.now();

  try {
    const { result: response, stats } = await runGeminiWithBudget({
      deadlineAt,
      stageLabel: 'Conflict detection',
      primaryCall: (abortSignal) =>
        ai.models.generateContent({
          model: PRIMARY_MODEL,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: CONFLICTS_ONLY_SCHEMA,
            abortSignal,
          },
        }),
      fallbackCall: (abortSignal) =>
        ai.models.generateContent({
          model: FALLBACK_MODEL,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: CONFLICTS_ONLY_SCHEMA,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            abortSignal,
          },
        }),
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ code: 'INVALID_AI_RESPONSE', error: 'Gemini returned an empty conflict response.' });
      return;
    }

    const parsedJson = JSON.parse(rawText) as { conflicts?: unknown };
    const validatedConflicts = z.array(BriefConflictSchema).safeParse(parsedJson?.conflicts ?? []);
    if (!validatedConflicts.success) {
      res.status(502).json({ code: 'INVALID_AI_RESPONSE', error: 'Conflict scan output failed structural validation.' });
      return;
    }

    const grounded = groundConflictsEvidence(validatedConflicts.data, rawInput);
    logTiming('/api/conflicts/detect', {
      model: stats.modelUsed,
      retries: stats.retries,
      totalMs: Math.round(performance.now() - tStart),
      status: 200,
    });
    res.json({ conflicts: grounded });
  } catch (err) {
    sendGeminiError(res, err, 'Conflict detection');
  }
});

const ChangeImpactRequestSchema = z.object({
  brief: AnalysisBriefSchema,
  proposedChange: z
    .string()
    .trim()
    .min(10, 'Describe the proposed scope change in at least 10 characters.')
    .max(6000),
  targetRequirementId: z.string().trim().max(128).optional(),
});

const CHANGE_IMPACT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    originalScopeSummary: { type: Type.STRING },
    impactSeverity: { type: Type.STRING, description: 'Low, Medium, High, or Critical' },
    impactSummary: { type: Type.STRING },
    impactedRequirementDetails: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          impactReason: { type: Type.STRING },
        },
        required: ['id', 'title', 'impactReason'],
      },
    },
    newRequirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          category: { type: Type.STRING },
          priority: { type: Type.STRING, description: 'Must-Have, Should-Have, or Nice-to-Have' },
        },
        required: ['title', 'description', 'category', 'priority'],
      },
    },
    affectedDependencies: { type: Type.ARRAY, items: { type: Type.STRING } },
    riskChanges: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          dimension: { type: Type.STRING },
          severity: { type: Type.STRING, description: 'High, Medium, or Low' },
          mitigation: { type: Type.STRING },
        },
        required: ['title', 'dimension', 'severity', 'mitigation'],
      },
    },
    deliverablesAffected: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          deliverableId: { type: Type.STRING },
          title: { type: Type.STRING },
          modificationNeeded: { type: Type.STRING },
        },
        required: ['title', 'modificationNeeded'],
      },
    },
    timelineAndComplexityImpact: { type: Type.STRING },
    clarificationQuestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          priority: { type: Type.STRING, description: 'P0, P1, or P2' },
          targetStakeholder: { type: Type.STRING },
          context: { type: Type.STRING },
        },
        required: ['question', 'priority', 'targetStakeholder', 'context'],
      },
    },
    recommendedActions: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'originalScopeSummary',
    'impactSeverity',
    'impactSummary',
    'impactedRequirementDetails',
    'newRequirements',
    'affectedDependencies',
    'riskChanges',
    'deliverablesAffected',
    'timelineAndComplexityImpact',
    'clarificationQuestions',
    'recommendedActions',
  ],
};

app.post('/api/change-impact', async (req, res) => {
  const parsedBody = ChangeImpactRequestSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: parsedBody.error.issues[0]?.message || 'Invalid change impact request.',
    });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY.',
    });
    return;
  }

  const { brief, proposedChange, targetRequirementId } = parsedBody.data;
  const targetReq = targetRequirementId
    ? [...brief.confirmedRequirements, ...brief.ambiguousRequirements].find(
        (r) => r.id === targetRequirementId
      )
    : undefined;

  const systemInstruction = [
    'You are CLARIVO Scope Change Impact Architect.',
    'Analyze a proposed client change or requirement modification against the existing project brief.',
    'Identify impacted existing requirements (reference their exact IDs), newly introduced requirements, technical dependencies affected, escalated/new risks, deliverables requiring updates, timeline & complexity impact, and client clarification questions.',
    'Classify impactSeverity honestly as Low, Medium, High, or Critical.',
  ].join('\n');

  const prompt = [
    `Project: ${brief.projectTitle} (${brief.clientName})`,
    `Executive Summary: ${brief.executiveSummary}`,
    `In Scope: ${brief.inScope.join(' | ')}`,
    `Out of Scope: ${brief.outOfScope.join(' | ') || 'None'}`,
    targetReq
      ? `Target Existing Requirement (${targetReq.id}): ${targetReq.title} — ${targetReq.description}`
      : 'Target Scope: General scope addition / modification',
    'Existing Requirements:',
    ...brief.confirmedRequirements.map((r) => `- ${r.id} (${r.reqCode || r.id}, ${r.priority}, ${r.status}): ${r.title} — ${r.description}`),
    ...brief.ambiguousRequirements.map((r) => `- ${r.id} (${r.reqCode || r.id}, Ambiguous): ${r.title} — ${r.description}`),
    'Existing Deliverables:',
    ...brief.functionalDeliverables.map((d) => `- ${d.id} (${d.phase}): ${d.title}`),
    'Existing Risks:',
    ...brief.scopeRisks.map((r) => `- ${r.id} (${r.dimension}, ${r.severity}): ${r.title}`),
    '--- PROPOSED CLIENT CHANGE ---',
    proposedChange,
  ].join('\n');

  const deadlineAt = Date.now() + getRequestBudgetMs();
  const tStart = performance.now();

  try {
    const { result: response, stats } = await runGeminiWithBudget({
      deadlineAt,
      stageLabel: 'Change impact analysis',
      primaryCall: (abortSignal) =>
        ai.models.generateContent({
          model: PRIMARY_MODEL,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: CHANGE_IMPACT_SCHEMA,
            abortSignal,
          },
        }),
      fallbackCall: (abortSignal) =>
        ai.models.generateContent({
          model: FALLBACK_MODEL,
          contents: prompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: CHANGE_IMPACT_SCHEMA,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            abortSignal,
          },
        }),
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ code: 'INVALID_AI_RESPONSE', error: 'Gemini returned an empty change impact response.' });
      return;
    }

    const parsedJson = JSON.parse(rawText);
    const candidate = {
      id: `chg-${Date.now()}`,
      createdAt: new Date().toISOString(),
      targetRequirementId: targetRequirementId || undefined,
      proposedChange,
      status: 'pending' as const,
      ...parsedJson,
    };

    const validated = ScopeChangeProposalSchema.safeParse(candidate);
    if (!validated.success) {
      res.status(502).json({ code: 'INVALID_AI_RESPONSE', error: 'Change impact analysis failed structural validation.' });
      return;
    }

    logTiming('/api/change-impact', {
      model: stats.modelUsed,
      retries: stats.retries,
      totalMs: Math.round(performance.now() - tStart),
      status: 200,
    });
    res.json({ proposal: validated.data });
  } catch (err) {
    sendGeminiError(res, err, 'Change impact analysis');
  }
});

const DependencySuggestRequestSchema = z.object({
  brief: AnalysisBriefSchema,
});

const DEPENDENCIES_ONLY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    dependencies: ANALYSIS_RESPONSE_SCHEMA.properties.dependencies,
  },
  required: ['dependencies'],
};

app.post('/api/dependencies/suggest', async (req, res) => {
  const parsedBody = DependencySuggestRequestSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: parsedBody.error.issues[0]?.message || 'Invalid dependency mapping request.',
    });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY.',
    });
    return;
  }

  const { brief } = parsedBody.data;
  const catalog = [
    ...brief.confirmedRequirements.map(
      (r) => `- ${r.id} (${r.reqCode || r.id}): ${r.title} [${r.category}] — ${r.description}`
    ),
    ...brief.ambiguousRequirements.map(
      (r) => `- ${r.id} (${r.reqCode || r.id}): ${r.title} [Ambiguous] — ${r.description}`
    ),
    ...brief.missingRequirements.map(
      (m) => `- ${m.id} (${m.reqCode || m.id}): ${m.title} [Missing/${m.category}]`
    ),
  ].join('\n');

  const systemInstruction = [
    'You are CLARIVO Dependency Architect.',
    'Map directional dependencies between requirements and technical components.',
    'Use exact requirement IDs from the provided catalog for sourceId, and either another requirement ID or a clean component ID (e.g. "comp-auth", "comp-payment-gateway", "comp-erp-sync") with targetLabel.',
    'Use relationType: "requires", "blocks", "conflicts_with", or "relates_to".',
  ].join('\n');

  const deadlineAt = Date.now() + getRequestBudgetMs();
  const tStart = performance.now();

  try {
    const { result: response, stats } = await runGeminiWithBudget({
      deadlineAt,
      stageLabel: 'Dependency mapping',
      primaryCall: (abortSignal) =>
        ai.models.generateContent({
          model: PRIMARY_MODEL,
          contents: `Project: ${brief.projectTitle}\nRequirements:\n${catalog}`,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: DEPENDENCIES_ONLY_SCHEMA,
            abortSignal,
          },
        }),
      fallbackCall: (abortSignal) =>
        ai.models.generateContent({
          model: FALLBACK_MODEL,
          contents: `Project: ${brief.projectTitle}\nRequirements:\n${catalog}`,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: DEPENDENCIES_ONLY_SCHEMA,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            abortSignal,
          },
        }),
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ code: 'INVALID_AI_RESPONSE', error: 'Gemini returned an empty dependency response.' });
      return;
    }

    const parsedJson = JSON.parse(rawText) as { dependencies?: unknown };
    const validated = z
      .array(RequirementDependencySchema)
      .safeParse(parsedJson?.dependencies ?? []);
    if (!validated.success) {
      res.status(502).json({ code: 'INVALID_AI_RESPONSE', error: 'Dependency mapping failed structural validation.' });
      return;
    }

    logTiming('/api/dependencies/suggest', {
      model: stats.modelUsed,
      retries: stats.retries,
      totalMs: Math.round(performance.now() - tStart),
      status: 200,
    });
    res.json({ dependencies: validated.data });
  } catch (err) {
    sendGeminiError(res, err, 'Dependency mapping');
  }
});

const TestCaseGenerateRequestSchema = z.object({
  brief: AnalysisBriefSchema,
  requirementIds: z.array(z.string().min(1)).max(25).optional(),
});

const TEST_CASES_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    testCases: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          relatedReqId: { type: Type.STRING },
          relatedReqCode: { type: Type.STRING },
          title: { type: Type.STRING },
          preconditions: { type: Type.STRING },
          acceptanceCriteria: { type: Type.ARRAY, items: { type: Type.STRING } },
          steps: { type: Type.ARRAY, items: { type: Type.STRING } },
          expectedResult: { type: Type.STRING },
          priority: {
            type: Type.STRING,
            description: 'Must-Have, Should-Have, or Nice-to-Have',
          },
        },
        required: [
          'relatedReqId',
          'relatedReqCode',
          'title',
          'preconditions',
          'acceptanceCriteria',
          'steps',
          'expectedResult',
          'priority',
        ],
      },
    },
  },
  required: ['testCases'],
};

app.post('/api/test-cases/generate', async (req, res) => {
  const parsedBody = TestCaseGenerateRequestSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: parsedBody.error.issues[0]?.message || 'Invalid test case generation request.',
    });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY.',
    });
    return;
  }

  const { brief, requirementIds } = parsedBody.data;
  const allReqs = [
    ...brief.confirmedRequirements.map((r, i) => ({
      id: r.id,
      reqCode: r.reqCode || `REQ-${String(i + 1).padStart(3, '0')}`,
      title: r.title,
      description: r.description,
      priority: r.priority,
      status: r.status,
    })),
    ...brief.ambiguousRequirements.map((a, i) => ({
      id: a.id,
      reqCode:
        a.reqCode ||
        `REQ-${String(brief.confirmedRequirements.length + i + 1).padStart(3, '0')}`,
      title: a.title,
      description: `${a.description} (Note: ${a.suggestedInterpretation})`,
      priority: 'Should-Have' as const,
      status: a.status,
    })),
  ];

  const targetReqs =
    requirementIds && requirementIds.length > 0
      ? allReqs.filter((r) => requirementIds.includes(r.id))
      : allReqs.filter((r) => r.status === 'approved').length > 0
        ? allReqs.filter((r) => r.status === 'approved')
        : allReqs.filter((r) => r.status !== 'rejected').slice(0, 6);

  if (targetReqs.length === 0) {
    res.status(400).json({
      error: 'No eligible requirements found to generate test cases.',
    });
    return;
  }

  const reqPromptList = targetReqs
    .slice(0, 12)
    .map(
      (r) =>
        `- ID: ${r.id} | Code: ${r.reqCode} | Priority: ${r.priority} | Title: ${r.title} | Spec: ${r.description}`
    )
    .join('\n');

  const systemInstruction = [
    'You are CLARIVO QA & Acceptance Criteria Architect.',
    'Generate practical, edge-case-aware QA verification test cases and testable acceptance criteria linked directly to the provided requirement IDs.',
    'Rules:',
    '- Generate 1-2 high-value test cases per requirement (cover happy path and key boundary/error/security cases).',
    '- Copy relatedReqId and relatedReqCode verbatim from the provided list.',
    '- Keep preconditions, steps, acceptanceCriteria, and expectedResult concrete and verifiable.',
  ].join('\n');

  const deadlineAt = Date.now() + getRequestBudgetMs();
  const tStart = performance.now();

  try {
    const { result: response, stats } = await runGeminiWithBudget({
      deadlineAt,
      stageLabel: 'Test case generation',
      primaryCall: (abortSignal) =>
        ai.models.generateContent({
          model: PRIMARY_MODEL,
          contents: `Project: ${brief.projectTitle} (${brief.clientName})\nTarget Requirements:\n${reqPromptList}`,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: TEST_CASES_RESPONSE_SCHEMA,
            abortSignal,
          },
        }),
      fallbackCall: (abortSignal) =>
        ai.models.generateContent({
          model: FALLBACK_MODEL,
          contents: `Project: ${brief.projectTitle} (${brief.clientName})\nTarget Requirements:\n${reqPromptList}`,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: TEST_CASES_RESPONSE_SCHEMA,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            abortSignal,
          },
        }),
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ code: 'INVALID_AI_RESPONSE', error: 'Gemini returned an empty test case response.' });
      return;
    }

    const parsedJson = JSON.parse(rawText) as { testCases?: unknown[] };
    const rawCases = Array.isArray(parsedJson?.testCases) ? parsedJson.testCases : [];
    const hydrated = rawCases.map((tc, idx) => ({
      ...(typeof tc === 'object' && tc !== null ? tc : {}),
      id: `tc-${Date.now()}-${idx}`,
      testCaseCode: `TEST-${String(idx + 1).padStart(3, '0')}`,
      status: 'pending',
      aiGenerated: true,
      executionStatus: 'not_executed',
    }));

    const validated = z.array(GeneratedTestCaseSchema).safeParse(hydrated);
    if (!validated.success) {
      res.status(502).json({ code: 'INVALID_AI_RESPONSE', error: 'Generated test cases failed structural validation.' });
      return;
    }

    logTiming('/api/test-cases/generate', {
      model: stats.modelUsed,
      retries: stats.retries,
      totalMs: Math.round(performance.now() - tStart),
      status: 200,
    });
    res.json({ testCases: validated.data });
  } catch (err) {
    sendGeminiError(res, err, 'Test case generation');
  }
});

// --- Client Approval Portal Endpoints ---
app.post('/api/portal/create', (req, res) => {
  const parsed = CreatePortalSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid portal link request.',
    });
    return;
  }
  const session = createPortalSession(parsed.data);
  res.status(201).json({
    session: {
      token: session.token,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      revoked: session.revoked,
    },
  });
});

app.get('/api/portal/status/:projectId', (req, res) => {
  const projectId = String(req.params.projectId || '').trim();
  if (!projectId) {
    res.status(400).json({ error: 'Project ID required.' });
    return;
  }
  const sessions = getPortalSessionsForProject(projectId).map((s) => ({
    token: s.token,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    revoked: s.revoked,
    syncedToBriefAt: s.syncedToBriefAt,
    submission: s.submission,
  }));
  res.json({ sessions });
});

app.post('/api/portal/revoke', (req, res) => {
  const schema = z.object({
    token: z.string().min(16).max(128),
    projectId: z.string().min(1).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid revoke request.' });
    return;
  }
  const revoked = revokePortalSession(parsed.data.token, parsed.data.projectId);
  if (!revoked) {
    res.status(404).json({ error: 'Portal link not found for this project.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/portal/mark-synced', (req, res) => {
  const schema = z.object({
    token: z.string().min(16).max(128),
    projectId: z.string().min(1).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sync confirmation.' });
    return;
  }
  markPortalSessionSynced(parsed.data.token, parsed.data.projectId);
  res.json({ ok: true });
});

app.get('/api/portal/:token', (req, res) => {
  const token = String(req.params.token || '').trim();
  const lookup = getPublicPortalDto(token);
  if (lookup.status === 'not_found') {
    res.status(404).json({ error: 'Client approval link not found.' });
    return;
  }
  if (lookup.status === 'revoked') {
    res.status(410).json({
      error: 'This client approval link has been revoked by the project owner.',
    });
    return;
  }
  if (lookup.status === 'expired') {
    res.status(410).json({ error: 'This client approval link has expired.' });
    return;
  }
  res.json({ portal: lookup.dto });
});

app.post('/api/portal/:token/submit', (req, res) => {
  const token = String(req.params.token || '').trim();
  const parsed = ClientPortalSubmissionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid client review payload.',
    });
    return;
  }
  const result = submitClientPortalFeedback(token, parsed.data);
  if (!result.ok) {
    res.status(result.code).json({ error: result.error });
    return;
  }
  res.json({ submission: result.submission });
});

// --- Multi-Format Document Intake Parser ---
app.post('/api/intake/parse-files', async (req, res) => {
  const parsed = ParseFilesRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid file upload payload.',
    });
    return;
  }

  try {
    const documents = await parseUploadedDocuments(parsed.data.files);
    res.json({ documents });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to parse uploaded files.';
    res.status(400).json({ error: message });
  }
});

// --- Intelligent Question Answer Re-evaluation ---
const QuestionReevaluateSchema = z.object({
  brief: AnalysisBriefSchema,
  questionId: z.string().min(1),
  answerText: z.string().trim().min(2).max(4000),
});

const QUESTION_REEVAL_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    relatedRequirementIds: { type: Type.ARRAY, items: { type: Type.STRING } },
    impactSummary: { type: Type.STRING },
    ambiguityUpdates: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          ambiguityId: { type: Type.STRING },
          clarificationNote: { type: Type.STRING },
        },
        required: ['ambiguityId', 'clarificationNote'],
      },
    },
    riskUpdates: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          riskId: { type: Type.STRING },
          updatedMitigationNote: { type: Type.STRING },
        },
        required: ['riskId', 'updatedMitigationNote'],
      },
    },
    resolvedConflictIds: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'relatedRequirementIds',
    'impactSummary',
    'ambiguityUpdates',
    'riskUpdates',
    'resolvedConflictIds',
  ],
};

app.post('/api/questions/reevaluate', async (req, res) => {
  const parsed = QuestionReevaluateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid question re-evaluation payload.',
    });
    return;
  }

  const { brief, questionId, answerText } = parsed.data;
  const question = brief.prioritisedQuestions.find((q) => q.id === questionId);
  if (!question) {
    res.status(404).json({ error: 'Target clarification question not found.' });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY.',
    });
    return;
  }

  const contextCatalog = [
    'Requirements:',
    ...brief.confirmedRequirements.map((r) => `- ${r.id} (${r.reqCode || r.id}): ${r.title}`),
    ...brief.ambiguousRequirements.map(
      (a) => `- ${a.id} (${a.reqCode || a.id}, Ambiguous): ${a.title} — ${a.ambiguityReason}`
    ),
    'Scope Risks:',
    ...brief.scopeRisks.map((r) => `- ${r.id}: ${r.title} (${r.dimension}, ${r.severity})`),
    'Conflicts:',
    ...(brief.conflicts || []).map((c) => `- ${c.id}: ${c.title} (${c.resolutionStatus})`),
  ].join('\n');

  const deadlineAt = Date.now() + getRequestBudgetMs();
  const tStart = performance.now();

  try {
    const { result: response, stats } = await runGeminiWithBudget({
      deadlineAt,
      stageLabel: 'Question re-evaluation',
      primaryCall: (abortSignal) =>
        ai.models.generateContent({
          model: PRIMARY_MODEL,
          contents: [
            `Question (${question.priority}, ${question.targetStakeholder}): ${question.question}`,
            `Context: ${question.context}`,
            `New Client Answer: ${answerText}`,
            contextCatalog,
          ].join('\n\n'),
          config: {
            systemInstruction:
              'You are CLARIVO Clarification Impact Analyzer. Map the client answer to exact relatedRequirementIds, add helpful clarification notes for matching ambiguities or risk mitigations, and identify any conflict IDs this answer resolves. Do not fabricate IDs outside the catalog.',
            responseMimeType: 'application/json',
            responseSchema: QUESTION_REEVAL_RESPONSE_SCHEMA,
            abortSignal,
          },
        }),
      fallbackCall: (abortSignal) =>
        ai.models.generateContent({
          model: FALLBACK_MODEL,
          contents: [
            `Question (${question.priority}, ${question.targetStakeholder}): ${question.question}`,
            `Context: ${question.context}`,
            `New Client Answer: ${answerText}`,
            contextCatalog,
          ].join('\n\n'),
          config: {
            systemInstruction:
              'You are CLARIVO Clarification Impact Analyzer. Map the client answer to exact relatedRequirementIds, add helpful clarification notes for matching ambiguities or risk mitigations, and identify any conflict IDs this answer resolves. Do not fabricate IDs outside the catalog.',
            responseMimeType: 'application/json',
            responseSchema: QUESTION_REEVAL_RESPONSE_SCHEMA,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            abortSignal,
          },
        }),
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ code: 'INVALID_AI_RESPONSE', error: 'Gemini returned an empty re-evaluation response.' });
      return;
    }

    const json = JSON.parse(rawText);
    logTiming('/api/questions/reevaluate', {
      model: stats.modelUsed,
      retries: stats.retries,
      totalMs: Math.round(performance.now() - tStart),
      status: 200,
    });
    res.json({ evaluation: json });
  } catch (err) {
    sendGeminiError(res, err, 'Question re-evaluation');
  }
});
