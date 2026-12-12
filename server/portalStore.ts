import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = process.env.VERCEL
  ? path.resolve(os.tmpdir(), 'clarivo-data')
  : path.resolve(__dirname, '..', '.clarivo-data');
const STORE_PATH = path.resolve(DATA_DIR, 'portal-sessions.json');

export const CreatePortalSessionSchema = z.object({
  projectId: z.string().trim().min(1).max(128),
  projectTitle: z.string().trim().min(1).max(200),
  clientName: z.string().trim().min(1).max(200),
  executiveSummary: z.string().trim().min(1).max(8000),
  expiresInHours: z.number().int().min(1).max(720).default(168),
  sharedRequirements: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        reqCode: z.string().min(1).max(32),
        title: z.string().min(1).max(300),
        description: z.string().min(1).max(3000),
        priority: z.string().min(1).max(40),
        category: z.string().min(1).max(120),
      })
    )
    .max(100),
  sharedQuestions: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        question: z.string().min(1).max(1500),
        priority: z.string().min(1).max(10),
        targetStakeholder: z.string().min(1).max(150),
        context: z.string().min(1).max(1500),
        answerNotes: z.string().max(3000).optional(),
      })
    )
    .max(100),
  sharedChangeProposals: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        proposedChange: z.string().min(1).max(3000),
        impactSummary: z.string().min(1).max(3000),
        timelineAndComplexityImpact: z.string().min(1).max(1500),
      })
    )
    .max(30)
    .default([]),
});

export const ClientPortalSubmissionSchema = z.object({
  reviewerName: z.string().trim().min(2, 'Please enter your name.').max(150),
  reviewerEmail: z.string().trim().email('Enter a valid email address.').max(200).optional().or(z.literal('')),
  requirementDecisions: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        decision: z.enum(['approved', 'rejected', 'needs_discussion']),
        comment: z.string().trim().max(1000).optional(),
      })
    )
    .max(100),
  questionAnswers: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        answer: z.string().trim().max(3000),
      })
    )
    .max(100),
  changeDecisions: z
    .array(
      z.object({
        id: z.string().min(1).max(128),
        decision: z.enum(['approved', 'rejected', 'needs_discussion']),
        comment: z.string().trim().max(1000).optional(),
      })
    )
    .max(30)
    .default([]),
  generalComment: z.string().trim().max(3000).optional(),
});

export interface PortalSubmission extends z.infer<typeof ClientPortalSubmissionSchema> {
  submittedAt: string;
}

export interface PortalSession extends z.infer<typeof CreatePortalSessionSchema> {
  token: string;
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
  revokedAt?: string;
  submission?: PortalSubmission;
  syncedToBriefAt?: string;
}

function ensureStoreDir(): void {
  if (!STORE_PATH.startsWith(DATA_DIR)) {
    throw new Error('Invalid portal store path');
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readSessions(): PortalSession[] {
  ensureStoreDir();
  if (!fs.existsSync(STORE_PATH)) return [];
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PortalSession[]) : [];
  } catch {
    return [];
  }
}

function writeSessions(sessions: PortalSession[]): void {
  ensureStoreDir();
  const tmpPath = `${STORE_PATH}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(sessions, null, 2), 'utf-8');
  fs.renameSync(tmpPath, STORE_PATH);
}

export function createPortalSession(
  input: z.infer<typeof CreatePortalSessionSchema>
): PortalSession {
  const token = crypto.randomBytes(24).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + input.expiresInHours * 3600 * 1000);

  const session: PortalSession = {
    ...input,
    token,
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    revoked: false,
  };

  const existing = readSessions();
  // Keep latest 200 sessions to avoid unbounded file growth
  const next = [session, ...existing].slice(0, 200);
  writeSessions(next);
  return session;
}

export function getPortalSessionsForProject(projectId: string): PortalSession[] {
  return readSessions().filter((s) => s.projectId === projectId);
}

export function revokePortalSession(token: string, projectId: string): PortalSession | null {
  const sessions = readSessions();
  let updated: PortalSession | null = null;
  const next = sessions.map((s) => {
    if (s.token === token && s.projectId === projectId) {
      updated = {
        ...s,
        revoked: true,
        revokedAt: new Date().toISOString(),
      };
      return updated;
    }
    return s;
  });
  if (updated) {
    writeSessions(next);
  }
  return updated;
}

export function markPortalSessionSynced(token: string, projectId: string): void {
  const sessions = readSessions();
  const next = sessions.map((s) =>
    s.token === token && s.projectId === projectId
      ? { ...s, syncedToBriefAt: new Date().toISOString() }
      : s
  );
  writeSessions(next);
}

export type PublicPortalLookupResult =
  | { status: 'not_found' }
  | { status: 'revoked' }
  | { status: 'expired' }
  | {
      status: 'active';
      dto: {
        token: string;
        projectTitle: string;
        clientName: string;
        executiveSummary: string;
        expiresAt: string;
        sharedRequirements: PortalSession['sharedRequirements'];
        sharedQuestions: PortalSession['sharedQuestions'];
        sharedChangeProposals: PortalSession['sharedChangeProposals'];
        submission?: PortalSubmission;
      };
    };

export function getPublicPortalDto(token: string): PublicPortalLookupResult {
  if (!token || token.length < 16 || token.length > 128) {
    return { status: 'not_found' };
  }
  const session = readSessions().find((s) => s.token === token);
  if (!session) return { status: 'not_found' };
  if (session.revoked) return { status: 'revoked' };
  if (Date.now() >= new Date(session.expiresAt).getTime()) {
    return { status: 'expired' };
  }

  // Strictly curated client-facing DTO — omits internal risks, conflicts, and private notes
  return {
    status: 'active',
    dto: {
      token: session.token,
      projectTitle: session.projectTitle,
      clientName: session.clientName,
      executiveSummary: session.executiveSummary,
      expiresAt: session.expiresAt,
      sharedRequirements: session.sharedRequirements,
      sharedQuestions: session.sharedQuestions,
      sharedChangeProposals: session.sharedChangeProposals,
      submission: session.submission,
    },
  };
}

export function submitClientPortalFeedback(
  token: string,
  payload: z.infer<typeof ClientPortalSubmissionSchema>
):
  | { ok: true; submission: PortalSubmission }
  | { ok: false; code: 404 | 410; error: string } {
  const sessions = readSessions();
  const target = sessions.find((s) => s.token === token);
  if (!target) {
    return { ok: false, code: 404, error: 'Portal link not found.' };
  }
  if (target.revoked) {
    return {
      ok: false,
      code: 410,
      error: 'This client approval link has been revoked by the project owner.',
    };
  }
  if (Date.now() >= new Date(target.expiresAt).getTime()) {
    return {
      ok: false,
      code: 410,
      error: 'This client approval link has expired.',
    };
  }

  const submission: PortalSubmission = {
    ...payload,
    submittedAt: new Date().toISOString(),
  };

  const next = sessions.map((s) =>
    s.token === token ? { ...s, submission } : s
  );
  writeSessions(next);
  return { ok: true, submission };
}
