import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getStorePaths(): { dataDir: string; storePath: string } {
  const customDir = process.env.CLARIVO_DATA_DIR?.trim();
  const dataDir = customDir
    ? path.resolve(customDir)
    : process.env.VERCEL
      ? path.resolve(os.tmpdir(), 'clarivo-data')
      : path.resolve(__dirname, '..', '.clarivo-data');
  return {
    dataDir,
    storePath: path.resolve(dataDir, 'portal-sessions.json'),
  };
}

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
  ownerUid?: string;
  ownerKeyHash?: string;
}

export interface PortalOwnerContext {
  uid?: string;
  ownerKey?: string;
}

export interface PortalSessionSummary {
  token: string;
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
  syncedToBriefAt?: string;
  submission?: PortalSubmission;
}

function ensureStoreDir(): { dataDir: string; storePath: string } {
  const { dataDir, storePath } = getStorePaths();
  if (!storePath.startsWith(dataDir)) {
    throw new Error('Invalid portal store path');
  }
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  return { dataDir, storePath };
}

function readSessions(): PortalSession[] {
  const { storePath } = ensureStoreDir();
  if (!fs.existsSync(storePath)) return [];
  try {
    const raw = fs.readFileSync(storePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PortalSession[]) : [];
  } catch {
    return [];
  }
}

function writeSessions(sessions: PortalSession[]): void {
  const { storePath } = ensureStoreDir();
  const tmpPath = `${storePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(sessions, null, 2), 'utf-8');
  fs.renameSync(tmpPath, storePath);
}

export function hashPortalOwnerKey(ownerKey: string): string {
  return crypto.createHash('sha256').update(ownerKey).digest('hex');
}

function safeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function toPortalSessionSummary(session: PortalSession): PortalSessionSummary {
  return {
    token: session.token,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    revoked: session.revoked,
    syncedToBriefAt: session.syncedToBriefAt,
    submission: session.submission,
  };
}

export function isCallerAuthorizedForSession(
  session: PortalSession,
  caller: PortalOwnerContext
): boolean {
  if (session.ownerUid) {
    return Boolean(caller.uid && safeHexEqual(caller.uid, session.ownerUid));
  }
  if (session.ownerKeyHash) {
    if (!caller.ownerKey) return false;
    return safeHexEqual(hashPortalOwnerKey(caller.ownerKey), session.ownerKeyHash);
  }
  // Legacy session without recorded owner metadata: only accessible if auth isn't forced
  return process.env.REQUIRE_FIREBASE_AUTH !== 'true';
}

export function canCallerManageProjectPortal(
  projectId: string,
  caller: PortalOwnerContext
): boolean {
  const existing = readSessions().filter((s) => s.projectId === projectId);
  if (existing.length === 0) return true;
  return existing.every((s) => isCallerAuthorizedForSession(s, caller));
}

export function createPortalSession(
  input: z.infer<typeof CreatePortalSessionSchema>,
  owner?: PortalOwnerContext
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
    ...(owner?.uid ? { ownerUid: owner.uid } : {}),
    ...(!owner?.uid && owner?.ownerKey
      ? { ownerKeyHash: hashPortalOwnerKey(owner.ownerKey) }
      : {}),
  };

  const existing = readSessions();
  // Keep latest 200 sessions to avoid unbounded file growth
  const next = [session, ...existing].slice(0, 200);
  writeSessions(next);
  return session;
}

export function getPortalSessionsForProject(
  projectId: string,
  caller: PortalOwnerContext = {}
): { ok: true; sessions: PortalSessionSummary[] } | { ok: false; code: 403; error: string } {
  const matching = readSessions().filter((s) => s.projectId === projectId);
  if (matching.length === 0) {
    return { ok: true, sessions: [] };
  }
  if (!matching.every((s) => isCallerAuthorizedForSession(s, caller))) {
    return {
      ok: false,
      code: 403,
      error: 'You are not authorized to inspect portal links for this project.',
    };
  }
  return {
    ok: true,
    sessions: matching.map(toPortalSessionSummary),
  };
}

export function revokePortalSession(
  token: string,
  projectId: string,
  caller: PortalOwnerContext = {}
):
  | { ok: true; session: PortalSessionSummary }
  | { ok: false; code: 403 | 404; error: string } {
  const sessions = readSessions();
  const target = sessions.find((s) => s.token === token && s.projectId === projectId);
  if (!target) {
    return { ok: false, code: 404, error: 'Portal link not found for this project.' };
  }
  if (!isCallerAuthorizedForSession(target, caller)) {
    return {
      ok: false,
      code: 403,
      error: 'You are not authorized to revoke this portal link.',
    };
  }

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
    return { ok: true, session: toPortalSessionSummary(updated) };
  }
  return { ok: false, code: 404, error: 'Portal link not found for this project.' };
}

export function markPortalSessionSynced(
  token: string,
  projectId: string,
  caller: PortalOwnerContext = {}
): { ok: true } | { ok: false; code: 403 | 404; error: string } {
  const sessions = readSessions();
  const target = sessions.find((s) => s.token === token && s.projectId === projectId);
  if (!target) {
    return { ok: false, code: 404, error: 'Portal link not found for this project.' };
  }
  if (!isCallerAuthorizedForSession(target, caller)) {
    return {
      ok: false,
      code: 403,
      error: 'You are not authorized to update sync status for this portal link.',
    };
  }
  const next = sessions.map((s) =>
    s.token === token && s.projectId === projectId
      ? { ...s, syncedToBriefAt: new Date().toISOString() }
      : s
  );
  writeSessions(next);
  return { ok: true };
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
