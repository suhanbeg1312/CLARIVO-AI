import 'dotenv/config';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { performance } from 'perf_hooks';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import {
  groundBriefEvidence,
  groundConflictsEvidence,
  recoverRiskAndConflictRequirementLinks,
  sanitizeBriefRelationships,
} from '../src/lib/evidence.ts';
import type { AnalysisBrief } from '../src/types/clarivo.ts';
import {
  AnalysisBriefSchema,
  BriefConflictSchema,
  GeneratedTestCaseSchema,
  RequirementDependencySchema,
  ScopeChangeProposalSchema,
  validateAnalysisBrief,
} from '../src/lib/validation.ts';
import {
  canCallerManageProjectPortal,
  ClientPortalSubmissionSchema,
  createPortalSession,
  CreatePortalSessionSchema,
  getPortalSessionsForProject,
  getPublicPortalDto,
  markPortalSessionSynced,
  type PortalOwnerContext,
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

const __serverFilename = fileURLToPath(import.meta.url);
const __serverDirname = path.dirname(__serverFilename);

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
}

interface AuthenticatedRequest extends Request {
  authUser?: VerifiedFirebaseUser;
}

const FIREBASE_SECURE_TOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
let cachedConfiguredProjectId: string | null = null;

export function resolveServerFirebaseProjectId(): string {
  const fromEnv =
    process.env.FIREBASE_PROJECT_ID?.trim() ||
    process.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (fromEnv) return fromEnv;
  if (cachedConfiguredProjectId !== null) return cachedConfiguredProjectId;
  try {
    const configPath = path.resolve(__serverDirname, '..', 'firebase-applet-config.json');
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
      projectId?: unknown;
    };
    cachedConfiguredProjectId =
      typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
  } catch {
    cachedConfiguredProjectId = '';
  }
  return cachedConfiguredProjectId;
}

async function fetchFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedFirebaseCerts && now < cachedFirebaseCerts.expiresAt) {
    return cachedFirebaseCerts.certs;
  }

  const res = await fetch(FIREBASE_SECURE_TOKEN_CERTS_URL, {
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch Firebase public certificates (${res.status}).`);
  }
  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.min(86_400, Math.max(60, Number(maxAgeMatch[1]))) : 3_600;
  cachedFirebaseCerts = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

export function verifyFirebaseJwtWithCerts(
  token: string,
  certsByKid: Record<string, string>,
  expectedProjectId: string,
  nowSec = Math.floor(Date.now() / 1000)
): VerifiedFirebaseUser | null {
  if (!expectedProjectId) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;
  if (!headerB64 || !payloadB64 || !signatureB64) return null;

  let header: { alg?: unknown; kid?: unknown };
  let payload: {
    aud?: unknown;
    iss?: unknown;
    sub?: unknown;
    exp?: unknown;
    iat?: unknown;
    auth_time?: unknown;
    email?: unknown;
  };
  try {
    header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf-8'));
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8'));
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }
  const certPem = certsByKid[header.kid];
  if (!certPem) return null;

  if (payload.aud !== expectedProjectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${expectedProjectId}`) return null;
  if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0 || payload.sub.length > 128) {
    return null;
  }
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSec) {
    return null;
  }
  if (typeof payload.iat !== 'number' || !Number.isFinite(payload.iat) || payload.iat > nowSec + 60) {
    return null;
  }
  if (
    payload.auth_time !== undefined &&
    (typeof payload.auth_time !== 'number' ||
      !Number.isFinite(payload.auth_time) ||
      payload.auth_time > nowSec + 60)
  ) {
    return null;
  }

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const signature = Buffer.from(signatureB64, 'base64url');
    if (!verifier.verify(certPem, signature)) {
      return null;
    }
  } catch {
    return null;
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
  };
}

export type FirebaseTokenVerifier = (token: string) => Promise<VerifiedFirebaseUser | null>;

let customTokenVerifierForTests: FirebaseTokenVerifier | null = null;

export function setFirebaseTokenVerifierForTests(verifier: FirebaseTokenVerifier | null): void {
  customTokenVerifierForTests = verifier;
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser | null> {
  if (customTokenVerifierForTests) {
    return customTokenVerifierForTests(token);
  }
  const projectId = resolveServerFirebaseProjectId();
  if (!projectId) return null;
  const certs = await fetchFirebasePublicCerts();
  return verifyFirebaseJwtWithCerts(token, certs, projectId);
}

function isPublicApiEndpoint(req: Request): boolean {
  if (req.method === 'GET' && req.path === '/health') {
    return true;
  }
  // Anonymous public client portal viewing & submission routes (capability-token protected)
  if (
    req.method === 'GET' &&
    /^\/portal\/[^/]+$/.test(req.path) &&
    !['/portal/create', '/portal/revoke', '/portal/mark-synced', '/portal/status'].includes(
      req.path
    )
  ) {
    return true;
  }
  if (req.method === 'POST' && /^\/portal\/[^/]+\/submit$/.test(req.path)) {
    return true;
  }
  return false;
}

function extractPortalOwnerContext(req: AuthenticatedRequest): PortalOwnerContext {
  const rawKey = req.header('x-clarivo-portal-key')?.trim() || '';
  const validKey = rawKey.length >= 16 && rawKey.length <= 128 ? rawKey : undefined;
  return {
    uid: req.authUser?.uid,
    ownerKey: validKey,
  };
}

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

app.use('/api', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (authHeader !== undefined) {
    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        code: 'UNAUTHORIZED',
        error: 'Malformed Authorization header. Expected Bearer token.',
      });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({
        code: 'UNAUTHORIZED',
        error: 'Empty Bearer authentication token.',
      });
      return;
    }
    try {
      const verified = await verifyFirebaseIdToken(token);
      if (!verified) {
        res.status(401).json({
          code: 'UNAUTHORIZED',
          error: 'Invalid or expired Firebase authentication token.',
        });
        return;
      }
      req.authUser = verified;
    } catch {
      res.status(401).json({
        code: 'UNAUTHORIZED',
        error: 'Unable to verify authentication token.',
      });
      return;
    }
  }

  if (
    process.env.REQUIRE_FIREBASE_AUTH === 'true' &&
    !isPublicApiEndpoint(req) &&
    !req.authUser
  ) {
    res.status(401).json({
      code: 'AUTH_REQUIRED',
      error: 'Authentication is required to access this CLARIVO endpoint.',
    });
    return;
  }

  next();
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
      description: 'Confirmed In Scope capabilities directly supported by the client source.',
    },
    outOfScope: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        'ONLY Explicitly Out of Scope exclusions or Proposed Phase 2 items directly stated by the client source (prefixed "[Explicitly Out of Scope] " or "[Proposed Phase 2] "). Return [] if none stated. NEVER place undecided or unconfirmed items here.',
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
          requirementType: {
            type: Type.STRING,
            enum: ['Functional', 'Non-Functional', 'Constraint'],
            description:
              'Functional for user/system behavior, Non-Functional for quality attributes (Security, Performance, etc.), Constraint for hard fixed budget/timeline/platform/vendor/regulatory limits.',
          },
          nfrCategory: {
            type: Type.STRING,
            enum: [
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
            ],
            description:
              'Only provide when requirementType is Non-Functional. Omit for Functional or Constraint. Keep Compatibility (browser/device/OS support) separate from Accessibility (WCAG, screen readers, ARIA). Use General only when no specific category fits.',
          },
          acceptanceCriteria: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description:
              '1-3 concise, testable verification bullets grounded strictly in stated client facts without inventing numeric SLAs or unstated obligations.',
          },
          priority: { type: Type.STRING, description: 'Must-Have, Should-Have, or Nice-to-Have' },
          evidenceQuote: { type: Type.STRING, description: 'Exact verbatim quote from the client text supporting this requirement.' },
          classification: { type: Type.STRING, description: 'Explicit if directly stated by the client, or Inferred if derived from context.' },
          interpretationConfidence: { type: Type.STRING, description: 'Model-estimated interpretation confidence: High, Medium, or Low.' },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: [
          'id',
          'title',
          'description',
          'category',
          'requirementType',
          'acceptanceCriteria',
          'priority',
          'evidenceQuote',
          'classification',
          'interpretationConfidence',
          'status',
        ],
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
          requirementType: {
            type: Type.STRING,
            enum: ['Functional', 'Non-Functional', 'Constraint'],
          },
          nfrCategory: {
            type: Type.STRING,
            enum: [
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
            ],
          },
          suggestedAcceptanceCriteria: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description:
              'Optional 1-2 provisional acceptance criteria aligned with suggestedInterpretation, pending client confirmation.',
          },
          ambiguityReason: { type: Type.STRING },
          suggestedInterpretation: { type: Type.STRING },
          evidenceQuote: {
            type: Type.STRING,
            description:
              'Complete verbatim source sentence or complete independent clause containing the vague or conflicting wording. Never truncate a sentence mid-thought.',
          },
          classification: { type: Type.STRING, description: 'Explicit or Inferred' },
          interpretationConfidence: { type: Type.STRING, description: 'High, Medium, or Low' },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: [
          'id',
          'title',
          'description',
          'requirementType',
          'ambiguityReason',
          'suggestedInterpretation',
          'evidenceQuote',
          'classification',
          'interpretationConfidence',
          'status',
        ],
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
          requirementType: {
            type: Type.STRING,
            enum: ['Functional', 'Non-Functional', 'Constraint'],
          },
          nfrCategory: {
            type: Type.STRING,
            enum: [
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
            ],
          },
          interpretationConfidence: { type: Type.STRING, description: 'High, Medium, or Low' },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: [
          'id',
          'title',
          'description',
          'rationale',
          'impact',
          'category',
          'requirementType',
          'interpretationConfidence',
          'status',
        ],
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
          relatedRequirementIds: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Exact requirement IDs (req-*, amb-*, miss-*) clarified by this question.',
          },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'question', 'priority', 'targetStakeholder', 'context', 'relatedRequirementIds', 'status'],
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
          relatedRequirementIds: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Exact requirement IDs (req-*, amb-*, miss-*) realized by this deliverable.',
          },
          completed: { type: Type.BOOLEAN },
        },
        required: ['id', 'title', 'description', 'acceptanceCriteria', 'phase', 'relatedRequirementIds', 'completed'],
      },
    },
    assumptions: {
      type: Type.ARRAY,
      description: '0-5 genuine, concise scoping assumptions made to interpret gaps. Return [] if none needed.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING, description: 'asm-1..asm-N' },
          statement: { type: Type.STRING },
          basis: { type: Type.STRING },
          riskIfWrong: { type: Type.STRING },
          relatedRequirementIds: { type: Type.ARRAY, items: { type: Type.STRING } },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'statement', 'basis', 'riskIfWrong', 'relatedRequirementIds', 'status'],
      },
    },
    constraints: {
      type: Type.ARRAY,
      description: '0-5 explicit project, timeline, budget, compliance, or technical constraints directly supported by verbatim source quotes. Return [] if none stated.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING, description: 'con-1..con-N' },
          category: {
            type: Type.STRING,
            enum: ['Technical', 'Security', 'Compliance', 'Timeline', 'Budget', 'Operational', 'Integration', 'General'],
          },
          statement: { type: Type.STRING },
          impact: { type: Type.STRING },
          evidenceQuote: { type: Type.STRING, description: 'Exact verbatim quote from client text proving this constraint.' },
        },
        required: ['id', 'category', 'statement', 'impact', 'evidenceQuote'],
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
          relatedRequirementIds: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Exact requirement IDs affected by this risk, or empty array if project-wide.',
          },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'title', 'dimension', 'severity', 'likelihood', 'mitigation', 'evidenceQuote', 'relatedRequirementIds', 'status'],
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
    'assumptions',
    'constraints',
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
  'assumptions',
  'constraints',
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

export class DeadlineTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeadlineTimeoutError';
  }
}

const RESPONSE_RESERVE_MS = 2_000;
const MIN_CALL_BUDGET_MS = 3_500;
const MIN_FALLBACK_BUDGET_MS = 6_000;
const MIN_RETRY_BUDGET_MS = 6_000;
const RETRY_BACKOFF_MS = 350;

export function getRequestBudgetMs(): number {
  return process.env.VERCEL ? 50_000 : 80_000;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function invokeWithDeadlineSignal<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  stageLabel: string
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const callPromise = Promise.resolve().then(() => fn(controller.signal));
  // Prevent unhandled rejections if an underlying SDK call rejects after the deadline race settles.
  callPromise.catch(() => undefined);

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const abortErr = new DeadlineTimeoutError(
        `${stageLabel} timed out after ${timeoutMs}ms waiting for Gemini.`
      );
      controller.abort(abortErr);
      reject(abortErr);
    }, timeoutMs);
  });

  try {
    return await Promise.race([callPromise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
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
      await delay(350 * Math.pow(2, attempt));
    }
  }
  throw lastError;
}

export interface BudgetCallStats {
  retries: number;
  fallbackUsed: boolean;
  modelUsed: string;
}

function classifyGeminiFailure(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  const isAbort =
    err instanceof DeadlineTimeoutError ||
    (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
    lower.includes('aborted') ||
    lower.includes('timeout');
  const isNonRetryable =
    msg.includes('API_KEY_INVALID') ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('400') ||
    msg.includes('403') ||
    msg.includes('404');
  const isTransientDemand =
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED');

  return { msg, isAbort, isNonRetryable, isTransientDemand };
}

export async function runGeminiWithBudget<T>(options: {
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
  const usableBeforePrimary = remainingBeforePrimary - RESPONSE_RESERVE_MS;
  if (usableBeforePrimary < MIN_CALL_BUDGET_MS) {
    throw new DeadlineTimeoutError(
      `Insufficient execution budget before ${stageLabel} (${Math.max(0, remainingBeforePrimary)}ms left).`
    );
  }

  // Reserve headroom for fallback execution when budget supports both calls without starving primary.
  const fallbackReserveMs =
    fallbackCall && usableBeforePrimary >= 12_000
      ? Math.min(20_000, Math.floor(usableBeforePrimary * 0.3))
      : 0;
  const primaryTimeoutMs = Math.max(MIN_CALL_BUDGET_MS, usableBeforePrimary - fallbackReserveMs);

  try {
    const result = await invokeWithDeadlineSignal(primaryCall, primaryTimeoutMs, stageLabel);
    return { result, stats };
  } catch (err) {
    const { isAbort, isNonRetryable, isTransientDemand } = classifyGeminiFailure(err);

    if (isNonRetryable) {
      throw err;
    }

    const usableAfterFail = deadlineAt - Date.now() - RESPONSE_RESERVE_MS;

    if (
      fallbackCall &&
      (isTransientDemand || isAbort) &&
      usableAfterFail - RETRY_BACKOFF_MS >= MIN_FALLBACK_BUDGET_MS
    ) {
      stats.retries += 1;
      stats.fallbackUsed = true;
      stats.modelUsed = FALLBACK_MODEL;
      await delay(RETRY_BACKOFF_MS);

      const fallbackTimeoutMs = deadlineAt - Date.now() - RESPONSE_RESERVE_MS;
      if (fallbackTimeoutMs < MIN_FALLBACK_BUDGET_MS) {
        if (isAbort) {
          throw new DeadlineTimeoutError(
            `${stageLabel} timed out after ${primaryTimeoutMs}ms and insufficient budget remained for fallback (${Math.max(0, fallbackTimeoutMs)}ms left).`
          );
        }
        throw err;
      }

      try {
        const result = await invokeWithDeadlineSignal(
          fallbackCall,
          fallbackTimeoutMs,
          `${stageLabel} fallback`
        );
        return { result, stats };
      } catch (fallbackErr) {
        const fallbackInfo = classifyGeminiFailure(fallbackErr);
        if (fallbackInfo.isAbort && isAbort) {
          throw new DeadlineTimeoutError(
            `${stageLabel} timed out on primary (${primaryTimeoutMs}ms) and fallback (${fallbackTimeoutMs}ms).`
          );
        }
        throw fallbackErr;
      }
    }

    if (!isAbort && usableAfterFail - RETRY_BACKOFF_MS >= MIN_RETRY_BUDGET_MS) {
      stats.retries += 1;
      await delay(RETRY_BACKOFF_MS);

      const retryTimeoutMs = deadlineAt - Date.now() - RESPONSE_RESERVE_MS;
      if (retryTimeoutMs < MIN_CALL_BUDGET_MS) {
        throw err;
      }

      try {
        const result = await invokeWithDeadlineSignal(
          primaryCall,
          retryTimeoutMs,
          `${stageLabel} retry`
        );
        return { result, stats };
      } catch (retryErr) {
        const retryInfo = classifyGeminiFailure(retryErr);
        const usableAfterRetry = deadlineAt - Date.now() - RESPONSE_RESERVE_MS;
        if (
          !retryInfo.isNonRetryable &&
          fallbackCall &&
          usableAfterRetry - RETRY_BACKOFF_MS >= MIN_FALLBACK_BUDGET_MS
        ) {
          stats.retries += 1;
          stats.fallbackUsed = true;
          stats.modelUsed = FALLBACK_MODEL;
          await delay(RETRY_BACKOFF_MS);
          const fallbackTimeoutMs = deadlineAt - Date.now() - RESPONSE_RESERVE_MS;
          if (fallbackTimeoutMs >= MIN_FALLBACK_BUDGET_MS) {
            return {
              result: await invokeWithDeadlineSignal(
                fallbackCall,
                fallbackTimeoutMs,
                `${stageLabel} fallback`
              ),
              stats,
            };
          }
        }
        if (retryInfo.isAbort) {
          throw new DeadlineTimeoutError(
            `${stageLabel} retry timed out after ${retryTimeoutMs}ms waiting for Gemini.`
          );
        }
        throw retryErr;
      }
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

export interface GeminiGenerateParams {
  model: string;
  contents: string;
  systemInstruction: string;
  responseSchema: unknown;
  thinkingLevel?: ThinkingLevel;
  abortSignal: AbortSignal;
}

export type GeminiRunner = (params: GeminiGenerateParams) => Promise<{ text?: string }>;

function createSdkGeminiRunner(ai: GoogleGenAI): GeminiRunner {
  return ({ model, contents, systemInstruction, responseSchema, thinkingLevel, abortSignal }) =>
    ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema,
        ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
        abortSignal,
      },
    });
}

function buildDefaultFallbackRiskRadar() {
  return [
    { axis: 'Ambiguity Exposure', score: 50, summary: 'Partial analysis: review ambiguous requirements manually.' },
    { axis: 'Scope Creep', score: 50, summary: 'Partial analysis: confirm in-scope boundaries with client.' },
    { axis: 'Technical Complexity', score: 50, summary: 'Partial analysis: verify technical dependencies.' },
    { axis: 'Timeline Pressure', score: 50, summary: 'Partial analysis: confirm delivery constraints.' },
    { axis: 'Integration Risk', score: 45, summary: 'Partial analysis: validate external integrations.' },
    { axis: 'Security & Compliance', score: 50, summary: 'Partial analysis: confirm security & compliance controls.' },
  ];
}

function stripEmptyOptionalNfrCategory(item: unknown): unknown {
  if (!item || typeof item !== 'object') return item;
  const record = { ...(item as Record<string, unknown>) };
  if (record.nfrCategory === '' || record.nfrCategory === null) {
    delete record.nfrCategory;
  }
  return record;
}

function normalizeRawCoreCandidate(raw: Record<string, unknown>): Record<string, unknown> {
  const out = { ...raw };
  if (Array.isArray(out.confirmedRequirements)) {
    out.confirmedRequirements = out.confirmedRequirements.map(stripEmptyOptionalNfrCategory);
  }
  if (Array.isArray(out.ambiguousRequirements)) {
    out.ambiguousRequirements = out.ambiguousRequirements.map(stripEmptyOptionalNfrCategory);
  }
  if (Array.isArray(out.missingRequirements)) {
    out.missingRequirements = out.missingRequirements.map((item) => {
      const cleaned = stripEmptyOptionalNfrCategory(item);
      if (cleaned && typeof cleaned === 'object') {
        const rec = { ...(cleaned as Record<string, unknown>) };
        delete rec.acceptanceCriteria;
        return rec;
      }
      return cleaned;
    });
  }
  return out;
}

export class AiResponseError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function executeAnalyzePipeline(
  input: {
    rawInput: string;
    projectTitleHint?: string;
    clientNameHint?: string;
    deferDependencies?: boolean;
  },
  deps: {
    generate: GeminiRunner;
    deadlineAt?: number;
  }
): Promise<{
  brief: AnalysisBrief;
  partialWarnings: string[];
  metrics: {
    coreModel: string;
    riskModel: string;
    geminiCoreMs: number;
    geminiRiskMs: number;
    geminiParallelMs: number;
    geminiDepsMs: number;
    retries: number;
    fallbackUsed: boolean;
    validateMs: number;
    groundMs: number;
  };
}> {
  const { rawInput, projectTitleHint, clientNameHint, deferDependencies = false } = input;
  const deadlineAt = deps.deadlineAt ?? Date.now() + getRequestBudgetMs();

  const coreSystemInstruction = [
    'You are CLARIVO, a principal software solutions architect and requirement intelligence analyst.',
    'Transform raw client emails, Slack dumps, or specs into a rigorous, structured, evidence-backed engineering & product brief.',
    'Classification & categorization rules:',
    '- Classify every requirementType accurately as Functional, Non-Functional, or Constraint.',
    '- Functional: user or system behavior, workflows, APIs, notifications, dashboards.',
    '- Non-Functional: quality attributes (Security, Performance, Scalability, Availability, Compliance, Compatibility, Accessibility, Observability, Data). Assign the most specific nfrCategory; use General only when no specific category fits, and omit nfrCategory for Functional/Constraint items.',
    '- Keep Compatibility and Accessibility strictly separate: browser, cross-browser, device, or OS compatibility MUST use nfrCategory "Compatibility" (NEVER "Accessibility"); reserve "Accessibility" strictly for WCAG, screen readers, ARIA, keyboard navigation, and assistive usability.',
    '- Constraint: hard fixed technical, budgetary, timeline, compliance, or operational restrictions stated by the client.',
    '- Do NOT invent security, performance, or compliance obligations (e.g., sub-200ms SLAs, 99.99% uptime, PCI-DSS, SOC 2, HIPAA) if unstated; instead capture omitted essentials in missingRequirements.',
    'Scope classification rules:',
    '- Confirmed In Scope (inScope[]): include ONLY capabilities directly supported by the client source.',
    '- Explicitly Out of Scope & Proposed Phase 2 (outOfScope[]): include ONLY exclusions explicitly rejected by the client ("[Explicitly Out of Scope] ...") or Phase 2 deferrals explicitly proposed by the client ("[Proposed Phase 2] ..."). Never invent Phase 2 decisions not stated by the client. Return [] if none were stated.',
    '- Unconfirmed / Requires Clarification: NEVER classify undecided features or open choices into outOfScope[]; preserve unresolved decisions in ambiguousRequirements, missingRequirements, and prioritisedQuestions.',
    'Accuracy & anti-fabrication rules:',
    '- When hosting/infrastructure, payment gateway, or competing delivery/tracking modes (e.g., live GPS tracking vs periodic status updates) are undecided or omitted, capture them as missingRequirements and prioritisedQuestions without inventing providers (never fabricate AWS/GCP/Azure/Stripe/PayPal), without treating either option as confirmed, and without fabricating GPS or performance specs.',
    '- Do NOT interpret basic order status tracking as live GPS tracking unless GPS/live map tracking is explicitly confirmed.',
    '- Do NOT confuse total/registered users with concurrent users.',
    'Structured criteria & conciseness rules:',
    '- Keep summaries, descriptions, rationales, and bullets concise (1 crisp sentence, <= 25 words).',
    '- Extract 4-7 confirmedRequirements (IDs req-1..req-N), 2-4 ambiguousRequirements (IDs amb-1..amb-N), 3-6 missingRequirements (IDs miss-1..miss-N), 4-6 prioritisedQuestions (P0/P1/P2), and 3-4 functionalDeliverables across Phase 1: Foundation, Phase 2: Core Build, and Phase 3: Launch.',
    '- For confirmedRequirements, write 1-3 concise, testable acceptanceCriteria bullets strictly grounded in stated facts (never invent numeric SLAs, percentages, or vague "works properly").',
    '- For ambiguousRequirements, highlight genuine vague adjectives ("fast", "modern", "scalable", "AI-powered", "seamless", "soon") or unquantified metrics present in the full source text; never create an ambiguity merely by truncating a complete source sentence, and never invent missing requirements or client decisions.',
    '- For missingRequirements, do NOT fabricate acceptanceCriteria or invent client decisions; explain clearly what engineering specification is missing and why.',
    '- Populate relatedRequirementIds on prioritisedQuestions and functionalDeliverables using exact req-*, amb-*, or miss-* IDs from this extraction.',
    'Assumptions & constraints rules:',
    '- Extract 0-5 practical scoping assumptions (asm-1..asm-N) only when needed to interpret unstated gaps, linking relatedRequirementIds.',
    '- Extract 0-5 constraints (con-1..con-N) ONLY when directly supported by an exact verbatim evidenceQuote in the client text. Never invent constraints.',
    'Strict evidence rules:',
    '- Every confirmedRequirement, ambiguousRequirement, and constraint MUST include a complete source sentence or complete independent clause as an exact verbatim evidenceQuote copied directly from the client input. Never truncate evidence quotes.',
    '- Include 3-5 measurable projectObjectives.',
    '- Set classification to "Explicit" or "Inferred", interpretationConfidence to "High", "Medium", or "Low", all status fields to "pending", and completed to false.',
    '- Calibrate readinessIndex (0-100) and readinessBreakdown honestly: unresolved architecture/vendor decisions and missing technical specs must reduce completeness, clarity, and overall readiness appropriately.',
  ].join('\n');

  const riskConflictSystemInstruction = [
    'You are CLARIVO Risk & Conflict Intelligence.',
    'Analyze the client request to score scope risks and detect genuine contradictions.',
    'Rules:',
    '- Keep summaries, mitigations, and explanations concise (1 crisp sentence, <= 25 words).',
    '- Clearly distinguish observed client source facts from AI-recommended engineering mitigations in summaries and mitigations (e.g., "Source gap: ... Recommended mitigation: ...").',
    '- Do NOT conflate registered users with concurrent users, do NOT treat basic order status updates as live GPS tracking, and do NOT invent unstated SLAs, compliance certifications, or vendors.',
    '- riskRadar MUST contain exactly 6 axes: "Ambiguity Exposure", "Scope Creep", "Technical Complexity", "Timeline Pressure", "Integration Risk", and "Security & Compliance", each scored 0-100.',
    '- Extract 3-5 scopeRisks with complete source sentences or complete independent clauses as exact verbatim evidenceQuote (never truncated fragments), relatedRequirementIds initialized to [] (linked deterministically after requirement grounding), and status "pending".',
    '- Detect genuine contradictions or competing constraints in conflicts[] (cite complete source sentences or complete independent clauses as exact verbatim quoteA and quoteB, never truncated fragments; set coexistencePossible appropriately, initialize relatedRequirementIds to [], and set resolutionStatus to "unresolved"). Return [] if no credible contradiction exists.',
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

  const tGeminiStart = performance.now();
  const [coreSettled, riskSettled] = await Promise.allSettled([
    (async () => {
      const t0 = performance.now();
      const out = await runGeminiWithBudget({
        deadlineAt,
        stageLabel: 'Core brief extraction',
        primaryCall: (abortSignal) =>
          deps.generate({
            model: PRIMARY_MODEL,
            contents: userPrompt,
            systemInstruction: coreSystemInstruction,
            responseSchema: CORE_ANALYSIS_SCHEMA,
            abortSignal,
          }),
        fallbackCall: (abortSignal) =>
          deps.generate({
            model: FALLBACK_MODEL,
            contents: userPrompt,
            systemInstruction: coreSystemInstruction,
            responseSchema: CORE_ANALYSIS_SCHEMA,
            thinkingLevel: ThinkingLevel.LOW,
            abortSignal,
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
          deps.generate({
            model: PRIMARY_MODEL,
            contents: userPrompt,
            systemInstruction: riskConflictSystemInstruction,
            responseSchema: RISK_CONFLICT_SCHEMA,
            abortSignal,
          }),
        fallbackCall: (abortSignal) =>
          deps.generate({
            model: FALLBACK_MODEL,
            contents: userPrompt,
            systemInstruction: riskConflictSystemInstruction,
            responseSchema: RISK_CONFLICT_SCHEMA,
            thinkingLevel: ThinkingLevel.LOW,
            abortSignal,
          }),
      });
      return { ...out, elapsedMs: Math.round(performance.now() - t0) };
    })(),
  ]);
  const geminiParallelMs = Math.round(performance.now() - tGeminiStart);

  if (coreSettled.status === 'rejected') {
    throw coreSettled.reason;
  }

  const coreOutcome = coreSettled.value;
  const coreText = (coreOutcome.result.text ?? '').trim();
  if (!coreText) {
    throw new AiResponseError(
      502,
      'INVALID_AI_RESPONSE',
      'Gemini returned an empty response. Please try analyzing again.'
    );
  }

  let coreJson: Record<string, unknown>;
  try {
    coreJson = normalizeRawCoreCandidate(JSON.parse(coreText) as Record<string, unknown>);
  } catch {
    throw new AiResponseError(
      502,
      'INVALID_AI_RESPONSE',
      'AI returned malformed JSON output. Please retry the analysis.'
    );
  }

  const partialWarnings: string[] = [];
  let riskJson: Record<string, unknown> = {
    riskRadar: buildDefaultFallbackRiskRadar(),
    scopeRisks: [],
    conflicts: [],
  };
  let riskModelUsed = 'fallback-partial';
  let geminiRiskMs = 0;
  let riskRetries = 0;
  let riskFallbackUsed = false;

  if (riskSettled.status === 'fulfilled') {
    const riskOutcome = riskSettled.value;
    riskModelUsed = riskOutcome.stats.modelUsed;
    geminiRiskMs = riskOutcome.elapsedMs;
    riskRetries = riskOutcome.stats.retries;
    riskFallbackUsed = riskOutcome.stats.fallbackUsed;
    const riskText = (riskOutcome.result.text ?? '').trim();
    if (riskText) {
      try {
        const parsedRisk = JSON.parse(riskText) as Record<string, unknown>;
        // Discard blindly guessed parallel relatedRequirementIds before merging so coincidental ID collisions
        // (e.g., guessing req-1) cannot attach false links; groundBriefEvidence() recovers quote-backed links safely.
        if (Array.isArray(parsedRisk.scopeRisks)) {
          parsedRisk.scopeRisks = parsedRisk.scopeRisks.map((item) =>
            item && typeof item === 'object'
              ? { ...(item as Record<string, unknown>), relatedRequirementIds: [] }
              : item
          );
        }
        if (Array.isArray(parsedRisk.conflicts)) {
          parsedRisk.conflicts = parsedRisk.conflicts.map((item) =>
            item && typeof item === 'object'
              ? { ...(item as Record<string, unknown>), relatedRequirementIds: [] }
              : item
          );
        }
        riskJson = parsedRisk;
      } catch {
        partialWarnings.push(
          'Risk & conflict intelligence returned malformed JSON; core brief was preserved.'
        );
      }
    } else {
      partialWarnings.push(
        'Risk & conflict intelligence returned an empty payload; core brief was preserved.'
      );
    }
  } else {
    const reasonMsg =
      riskSettled.reason instanceof Error ? riskSettled.reason.message : String(riskSettled.reason);
    if (reasonMsg.includes('API_KEY_INVALID') || reasonMsg.includes('PERMISSION_DENIED')) {
      throw riskSettled.reason;
    }
    partialWarnings.push(
      'Risk & conflict intelligence failed or timed out; core extracted brief was preserved.'
    );
  }

  let dependenciesList: unknown[] = [];
  let geminiDepsMs = 0;
  let depsRetries = 0;

  if (!deferDependencies && deadlineAt - Date.now() >= 7_000) {
    const confirmedArr = Array.isArray(coreJson.confirmedRequirements)
      ? (coreJson.confirmedRequirements as {
          id?: string;
          title?: string;
          category?: string;
          requirementType?: string;
          nfrCategory?: string;
        }[])
      : [];
    const ambiguousArr = Array.isArray(coreJson.ambiguousRequirements)
      ? (coreJson.ambiguousRequirements as { id?: string; title?: string; requirementType?: string }[])
      : [];
    const constraintsArr = Array.isArray(coreJson.constraints)
      ? (coreJson.constraints as { id?: string; category?: string; statement?: string }[])
      : [];
    const catalog = [
      ...confirmedArr.map(
        (r) =>
          `- ${r.id}: ${r.title} [${r.requirementType || 'Functional'}${r.nfrCategory ? `/${r.nfrCategory}` : ''} | ${r.category || 'General'}]`
      ),
      ...ambiguousArr.map((a) => `- ${a.id}: ${a.title} [Ambiguous/${a.requirementType || 'Functional'}]`),
      ...(constraintsArr.length > 0
        ? ['Constraints:', ...constraintsArr.map((c) => `- ${c.id} (${c.category}): ${c.statement}`)]
        : []),
    ].join('\n');

    if (catalog) {
      try {
        const tDep0 = performance.now();
        const depOutcome = await runGeminiWithBudget({
          deadlineAt,
          stageLabel: 'Dependency identification',
          primaryCall: (abortSignal) =>
            deps.generate({
              model: PRIMARY_MODEL,
              contents: `Requirements:\n${catalog}`,
              systemInstruction:
                'Map 3-6 key directional dependencies using exact requirement IDs from the list for sourceId and either another requirement ID or component ID (e.g. comp-auth, comp-payments, comp-erp-sync with targetLabel). Keep reason to 1 crisp sentence.',
              responseSchema: DEPENDENCIES_ONLY_SCHEMA,
              abortSignal,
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
        partialWarnings.push(
          'Dependency mapping timed out or failed; core extracted brief was preserved.'
        );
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
    throw new AiResponseError(502, 'INVALID_AI_RESPONSE', validated.error);
  }

  const tGroundStart = performance.now();
  const groundedBrief = groundBriefEvidence(validated.data, rawInput);
  const groundMs = Math.round(performance.now() - tGroundStart);

  return {
    brief: groundedBrief,
    partialWarnings,
    metrics: {
      coreModel: coreOutcome.stats.modelUsed,
      riskModel: riskModelUsed,
      geminiCoreMs: coreOutcome.elapsedMs,
      geminiRiskMs,
      geminiParallelMs,
      geminiDepsMs,
      retries: coreOutcome.stats.retries + riskRetries + depsRetries,
      fallbackUsed: coreOutcome.stats.fallbackUsed || riskFallbackUsed,
      validateMs,
      groundMs,
    },
  };
}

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

  try {
    const result = await executeAnalyzePipeline(parsedBody.data, {
      generate: createSdkGeminiRunner(ai),
      deadlineAt,
    });

    logTiming('/api/analyze', {
      reqId,
      chars: parsedBody.data.rawInput.length,
      deferDependencies: parsedBody.data.deferDependencies ?? false,
      ...result.metrics,
      partialWarnings: result.partialWarnings.length,
      totalMs: Math.round(performance.now() - tReqStart),
      status: 200,
    });

    res.json({
      brief: result.brief,
      ...(result.partialWarnings.length > 0
        ? { partialWarnings: result.partialWarnings }
        : {}),
    });
  } catch (err) {
    if (err instanceof AiResponseError) {
      logTiming('/api/analyze', {
        reqId,
        chars: parsedBody.data.rawInput.length,
        status: err.status,
        code: err.code,
        totalMs: Math.round(performance.now() - tReqStart),
      });
      res.status(err.status).json({
        code: err.code,
        error: err.message,
      });
      return;
    }
    const errInfo = sendGeminiError(res, err, 'Requirement analysis');
    logTiming('/api/analyze', {
      reqId,
      chars: parsedBody.data.rawInput.length,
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
    ...brief.confirmedRequirements.map(
      (r) =>
        `${r.id} (${r.reqCode || r.id}, ${r.requirementType || 'Functional'}${r.nfrCategory ? `/${r.nfrCategory}` : ''}): ${r.title} — "${r.evidenceQuote}"`
    ),
    ...brief.ambiguousRequirements.map(
      (r) =>
        `${r.id} (${r.reqCode || r.id}, Ambiguous/${r.requirementType || 'Functional'}): ${r.title} — "${r.evidenceQuote}"`
    ),
    ...(brief.constraints || []).map(
      (c) => `Constraint ${c.id} (${c.category}): ${c.statement}${c.evidenceQuote ? ` — "${c.evidenceQuote}"` : ''}`
    ),
  ].join('\n');

  const systemInstruction = [
    'You are CLARIVO Conflict Intelligence.',
    'Analyze the client request, constraints, and extracted requirements to detect genuine contradictions or competing constraints (security vs open access, aggressive deadline vs heavy compliance/ERP scope, mutually exclusive UX rules).',
    'Rules:',
    '- Do NOT classify every difference as a contradiction. Distinguish genuine logical conflicts from requirements that can coexist under different roles or phases (set coexistencePossible accordingly).',
    '- quoteA and quoteB MUST be exact verbatim substrings copied from the original client input.',
    '- Include relatedRequirementIds referencing exact requirement IDs from the provided requirement catalog.',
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

    const groundedConflicts = groundConflictsEvidence(validatedConflicts.data, rawInput);
    const augmented = recoverRiskAndConflictRequirementLinks(
      { ...brief, conflicts: groundedConflicts },
      rawInput
    );
    const sanitized = sanitizeBriefRelationships(augmented);
    logTiming('/api/conflicts/detect', {
      model: stats.modelUsed,
      retries: stats.retries,
      totalMs: Math.round(performance.now() - tStart),
      status: 200,
    });
    res.json({ conflicts: sanitized.conflicts || [] });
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
    ...brief.confirmedRequirements.map(
      (r) =>
        `- ${r.id} (${r.reqCode || r.id}, ${r.requirementType || 'Functional'}${r.nfrCategory ? `/${r.nfrCategory}` : ''}, ${r.priority}, ${r.status}): ${r.title} — ${r.description}`
    ),
    ...brief.ambiguousRequirements.map(
      (r) => `- ${r.id} (${r.reqCode || r.id}, Ambiguous/${r.requirementType || 'Functional'}): ${r.title} — ${r.description}`
    ),
    ...(brief.constraints && brief.constraints.length > 0
      ? [
          'Project Constraints:',
          ...brief.constraints.map((c) => `- ${c.id} (${c.category}): ${c.statement} — Impact: ${c.impact}`),
        ]
      : []),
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

export async function executeDependencySuggestPipeline(
  brief: AnalysisBrief,
  deps: {
    generate: GeminiRunner;
    deadlineAt?: number;
  }
) {
  const catalog = [
    ...brief.confirmedRequirements.map(
      (r) =>
        `- ${r.id} (${r.reqCode || r.id}): ${r.title} [${r.requirementType || 'Functional'}${r.nfrCategory ? `/${r.nfrCategory}` : ''} | ${r.category}] — ${r.description}`
    ),
    ...brief.ambiguousRequirements.map(
      (r) =>
        `- ${r.id} (${r.reqCode || r.id}): ${r.title} [Ambiguous/${r.requirementType || 'Functional'}] — ${r.description}`
    ),
    ...brief.missingRequirements.map(
      (m) =>
        `- ${m.id} (${m.reqCode || m.id}): ${m.title} [Missing/${m.requirementType || 'Functional'}${m.nfrCategory ? `/${m.nfrCategory}` : ''}]`
    ),
    ...(brief.constraints && brief.constraints.length > 0
      ? [
          'Constraints:',
          ...brief.constraints.map((c) => `- ${c.id} (${c.category}): ${c.statement}`),
        ]
      : []),
  ].join('\n');

  const systemInstruction = [
    'You are CLARIVO Dependency Architect.',
    'Map directional dependencies between requirements and technical components, factoring in functional capabilities, non-functional requirements, and stated project constraints.',
    'Use exact requirement IDs from the provided catalog for sourceId, and either another requirement ID or a clean component ID (e.g. "comp-auth", "comp-payment-gateway", "comp-erp-sync") with targetLabel.',
    'Use relationType: "requires", "blocks", "conflicts_with", or "relates_to".',
  ].join('\n');

  const deadlineAt = deps.deadlineAt ?? Date.now() + getRequestBudgetMs();
  const { result: response, stats } = await runGeminiWithBudget({
    deadlineAt,
    stageLabel: 'Dependency mapping',
    primaryCall: (abortSignal) =>
      deps.generate({
        model: PRIMARY_MODEL,
        contents: `Project: ${brief.projectTitle}\nRequirements:\n${catalog}`,
        systemInstruction,
        responseSchema: DEPENDENCIES_ONLY_SCHEMA,
        abortSignal,
      }),
    fallbackCall: (abortSignal) =>
      deps.generate({
        model: FALLBACK_MODEL,
        contents: `Project: ${brief.projectTitle}\nRequirements:\n${catalog}`,
        systemInstruction,
        responseSchema: DEPENDENCIES_ONLY_SCHEMA,
        thinkingLevel: ThinkingLevel.LOW,
        abortSignal,
      }),
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new AiResponseError(502, 'INVALID_AI_RESPONSE', 'Gemini returned an empty dependency response.');
  }

  let parsedJson: { dependencies?: unknown };
  try {
    parsedJson = JSON.parse(rawText) as { dependencies?: unknown };
  } catch {
    throw new AiResponseError(502, 'INVALID_AI_RESPONSE', 'Dependency mapping returned malformed JSON.');
  }
  const validated = z
    .array(RequirementDependencySchema)
    .safeParse(parsedJson?.dependencies ?? []);
  if (!validated.success) {
    throw new AiResponseError(502, 'INVALID_AI_RESPONSE', 'Dependency mapping failed structural validation.');
  }

  const sanitized = sanitizeBriefRelationships({ ...brief, dependencies: validated.data });
  return {
    dependencies: sanitized.dependencies || [],
    stats,
  };
}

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

  const deadlineAt = Date.now() + getRequestBudgetMs();
  const tStart = performance.now();

  try {
    const { dependencies, stats } = await executeDependencySuggestPipeline(
      parsedBody.data.brief,
      { generate: createSdkGeminiRunner(ai), deadlineAt }
    );

    logTiming('/api/dependencies/suggest', {
      model: stats.modelUsed,
      retries: stats.retries,
      totalMs: Math.round(performance.now() - tStart),
      status: 200,
    });
    res.json({ dependencies });
  } catch (err) {
    if (err instanceof AiResponseError) {
      res.status(err.status).json({ code: err.code, error: err.message });
      return;
    }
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

export async function executeTestCaseGenerationPipeline(
  input: {
    brief: AnalysisBrief;
    requirementIds?: string[];
  },
  deps: {
    generate: GeminiRunner;
    deadlineAt?: number;
  }
) {
  const { brief, requirementIds } = input;
  const allReqs = [
    ...brief.confirmedRequirements.map((r, i) => ({
      id: r.id,
      reqCode: r.reqCode || `REQ-${String(i + 1).padStart(3, '0')}`,
      title: r.title,
      description: r.description,
      requirementType: r.requirementType || 'Functional',
      nfrCategory: r.nfrCategory,
      acceptanceCriteria: r.acceptanceCriteria,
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
      requirementType: a.requirementType || 'Functional',
      nfrCategory: a.nfrCategory,
      acceptanceCriteria: a.acceptanceCriteria || a.suggestedAcceptanceCriteria,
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
    throw new AiResponseError(
      400,
      'VALIDATION_ERROR',
      'No eligible requirements found to generate test cases.'
    );
  }

  const reqPromptList = targetReqs
    .slice(0, 12)
    .map(
      (r) =>
        `- ID: ${r.id} | Code: ${r.reqCode} | Type: ${r.requirementType}${r.nfrCategory ? ` (${r.nfrCategory})` : ''} | Priority: ${r.priority} | Title: ${r.title} | Spec: ${r.description}${r.acceptanceCriteria?.length ? ` | Criteria: ${r.acceptanceCriteria.join('; ')}` : ''}`
    )
    .join('\n');

  const systemInstruction = [
    'You are CLARIVO QA & Acceptance Criteria Architect.',
    'Generate practical, edge-case-aware QA verification test cases and testable acceptance criteria linked directly to the provided requirement IDs.',
    'Rules:',
    '- Generate 1-2 high-value test cases per requirement (cover happy path and key boundary/error/security cases).',
    '- Align test steps and acceptanceCriteria with the requirement Type, NFR category, and stated Criteria when present.',
    '- Copy relatedReqId and relatedReqCode verbatim from the provided list.',
    '- Keep preconditions, steps, acceptanceCriteria, and expectedResult concrete and verifiable.',
  ].join('\n');

  const deadlineAt = deps.deadlineAt ?? Date.now() + getRequestBudgetMs();
  const { result: response, stats } = await runGeminiWithBudget({
    deadlineAt,
    stageLabel: 'Test case generation',
    primaryCall: (abortSignal) =>
      deps.generate({
        model: PRIMARY_MODEL,
        contents: `Project: ${brief.projectTitle} (${brief.clientName})\nTarget Requirements:\n${reqPromptList}`,
        systemInstruction,
        responseSchema: TEST_CASES_RESPONSE_SCHEMA,
        abortSignal,
      }),
    fallbackCall: (abortSignal) =>
      deps.generate({
        model: FALLBACK_MODEL,
        contents: `Project: ${brief.projectTitle} (${brief.clientName})\nTarget Requirements:\n${reqPromptList}`,
        systemInstruction,
        responseSchema: TEST_CASES_RESPONSE_SCHEMA,
        thinkingLevel: ThinkingLevel.LOW,
        abortSignal,
      }),
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new AiResponseError(502, 'INVALID_AI_RESPONSE', 'Gemini returned an empty test case response.');
  }

  let parsedJson: { testCases?: unknown[] };
  try {
    parsedJson = JSON.parse(rawText) as { testCases?: unknown[] };
  } catch {
    throw new AiResponseError(502, 'INVALID_AI_RESPONSE', 'Test case generator returned malformed JSON.');
  }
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
    throw new AiResponseError(502, 'INVALID_AI_RESPONSE', 'Generated test cases failed structural validation.');
  }

  const sanitized = sanitizeBriefRelationships({ ...brief, testCases: validated.data });
  const normalizedCases = (sanitized.testCases || []).map((tc, idx) => ({
    ...tc,
    testCaseCode: `TEST-${String(idx + 1).padStart(3, '0')}`,
  }));

  return {
    testCases: normalizedCases,
    stats,
  };
}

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

  const deadlineAt = Date.now() + getRequestBudgetMs();
  const tStart = performance.now();

  try {
    const { testCases, stats } = await executeTestCaseGenerationPipeline(
      parsedBody.data,
      { generate: createSdkGeminiRunner(ai), deadlineAt }
    );

    logTiming('/api/test-cases/generate', {
      model: stats.modelUsed,
      retries: stats.retries,
      totalMs: Math.round(performance.now() - tStart),
      status: 200,
    });
    res.json({ testCases });
  } catch (err) {
    if (err instanceof AiResponseError) {
      res.status(err.status).json({ code: err.code, error: err.message });
      return;
    }
    sendGeminiError(res, err, 'Test case generation');
  }
});

// --- Client Approval Portal Endpoints ---
app.post('/api/portal/create', (req: AuthenticatedRequest, res) => {
  const owner = extractPortalOwnerContext(req);
  if (!owner.uid && !owner.ownerKey) {
    res.status(401).json({
      error: 'Authentication or a valid portal ownership key is required to create portal links.',
    });
    return;
  }

  const parsed = CreatePortalSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid portal link request.',
    });
    return;
  }

  if (!canCallerManageProjectPortal(parsed.data.projectId, owner)) {
    res.status(403).json({
      error: 'You are not authorized to manage portal links for this project.',
    });
    return;
  }

  const session = createPortalSession(parsed.data, owner);
  res.status(201).json({
    session: {
      token: session.token,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      revoked: session.revoked,
    },
  });
});

app.get('/api/portal/status/:projectId', (req: AuthenticatedRequest, res) => {
  const projectId = String(req.params.projectId || '').trim();
  if (!projectId) {
    res.status(400).json({ error: 'Project ID required.' });
    return;
  }
  const owner = extractPortalOwnerContext(req);
  const result = getPortalSessionsForProject(projectId, owner);
  if (!result.ok) {
    res.status(result.code).json({ error: result.error });
    return;
  }
  res.json({ sessions: result.sessions });
});

app.post('/api/portal/revoke', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    token: z.string().min(16).max(128),
    projectId: z.string().min(1).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid revoke request.' });
    return;
  }
  const owner = extractPortalOwnerContext(req);
  const revoked = revokePortalSession(parsed.data.token, parsed.data.projectId, owner);
  if (!revoked.ok) {
    res.status(revoked.code).json({ error: revoked.error });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/portal/mark-synced', (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    token: z.string().min(16).max(128),
    projectId: z.string().min(1).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sync confirmation.' });
    return;
  }
  const owner = extractPortalOwnerContext(req);
  const synced = markPortalSessionSynced(parsed.data.token, parsed.data.projectId, owner);
  if (!synced.ok) {
    res.status(synced.code).json({ error: synced.error });
    return;
  }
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
