import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  Shield,
  Trash2,
  X,
} from 'lucide-react';
import { getFirebaseAuthHeaders } from '../../lib/firebase.ts';
import type { AnalysisBrief } from '../../types/clarivo.ts';

const PORTAL_OWNER_KEYS_STORAGE = 'clarivo_portal_owner_keys_v1';

function getOrCreatePortalOwnerKey(projectId: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage.getItem(PORTAL_OWNER_KEYS_STORAGE);
    const map: Record<string, string> = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    if (typeof map[projectId] === 'string' && map[projectId].length >= 16) {
      return map[projectId];
    }
    const bytes = new Uint8Array(24);
    window.crypto.getRandomValues(bytes);
    const newKey = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    map[projectId] = newKey;
    window.localStorage.setItem(PORTAL_OWNER_KEYS_STORAGE, JSON.stringify(map));
    return newKey;
  } catch {
    return '';
  }
}

interface PortalSessionSummary {
  token: string;
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
  syncedToBriefAt?: string;
  submission?: {
    reviewerName: string;
    reviewerEmail?: string;
    submittedAt: string;
    requirementDecisions: {
      id: string;
      decision: 'approved' | 'rejected' | 'needs_discussion';
      comment?: string;
    }[];
    questionAnswers: { id: string; answer: string }[];
    changeDecisions: {
      id: string;
      decision: 'approved' | 'rejected' | 'needs_discussion';
      comment?: string;
    }[];
    generalComment?: string;
  };
}

interface ClientPortalModalProps {
  projectId: string;
  brief: AnalysisBrief;
  onClose: () => void;
  onApplySubmission: (
    submission: NonNullable<PortalSessionSummary['submission']>
  ) => void;
}

export function ClientPortalModal({
  projectId,
  brief,
  onClose,
  onApplySubmission,
}: ClientPortalModalProps) {
  const [selectedReqIds, setSelectedReqIds] = useState<string[]>(() =>
    brief.confirmedRequirements
      .filter((r) => r.status !== 'rejected')
      .map((r) => r.id)
  );
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>(() =>
    brief.prioritisedQuestions
      .filter((q) => q.status !== 'rejected')
      .map((q) => q.id)
  );
  const [selectedChangeIds, setSelectedChangeIds] = useState<string[]>([]);
  const [expiresInHours, setExpiresInHours] = useState<number>(168);

  const [sessions, setSessions] = useState<PortalSessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const getPortalRequestHeaders = useCallback(async () => {
    const authHeaders = await getFirebaseAuthHeaders();
    const ownerKey = getOrCreatePortalOwnerKey(projectId);
    return {
      ...authHeaders,
      ...(ownerKey ? { 'X-Clarivo-Portal-Key': ownerKey } : {}),
    };
  }, [projectId]);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getPortalRequestHeaders();
      const res = await fetch(
        `/api/portal/status/${encodeURIComponent(projectId)}`,
        { headers }
      );
      const body = await res.json().catch(() => null);
      if (res.ok && Array.isArray(body?.sessions)) {
        setSessions(body.sessions);
      } else if (!res.ok && body?.error) {
        setError(body.error);
      }
    } catch {
      // Ignore transient fetch failure
    } finally {
      setLoading(false);
    }
  }, [getPortalRequestHeaders, projectId]);

  useEffect(() => {
    void fetchSessions();
  }, [fetchSessions]);

  const handleCreate = async () => {
    setCreating(true);
    setError(null);
    try {
      const sharedRequirements = brief.confirmedRequirements
        .filter((r) => selectedReqIds.includes(r.id))
        .map((r, idx) => ({
          id: r.id,
          reqCode: r.reqCode || `REQ-${String(idx + 1).padStart(3, '0')}`,
          title: r.title,
          description: r.description,
          priority: r.priority,
          category: r.category,
        }));

      const sharedQuestions = brief.prioritisedQuestions
        .filter((q) => selectedQuestionIds.includes(q.id))
        .map((q) => ({
          id: q.id,
          question: q.question,
          priority: q.priority,
          targetStakeholder: q.targetStakeholder,
          context: q.context,
          answerNotes: q.answerNotes,
        }));

      const sharedChangeProposals = (brief.changeProposals || [])
        .filter((c) => selectedChangeIds.includes(c.id))
        .map((c) => ({
          id: c.id,
          proposedChange: c.proposedChange,
          impactSummary: c.impactSummary,
          timelineAndComplexityImpact: c.timelineAndComplexityImpact,
        }));

      const portalHeaders = await getPortalRequestHeaders();
      const res = await fetch('/api/portal/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...portalHeaders },
        body: JSON.stringify({
          projectId,
          projectTitle: brief.projectTitle,
          clientName: brief.clientName,
          executiveSummary: brief.executiveSummary,
          expiresInHours,
          sharedRequirements,
          sharedQuestions,
          sharedChangeProposals,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error || 'Could not create portal share link.');
        return;
      }
      await fetchSessions();
    } catch {
      setError('Unable to reach server to create portal link.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (token: string) => {
    const portalHeaders = await getPortalRequestHeaders();
    const res = await fetch('/api/portal/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...portalHeaders },
      body: JSON.stringify({ token, projectId }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(body?.error || 'Could not revoke portal link.');
      return;
    }
    await fetchSessions();
  };

  const handleSyncSubmission = async (session: PortalSessionSummary) => {
    if (!session.submission) return;
    onApplySubmission(session.submission);
    const portalHeaders = await getPortalRequestHeaders();
    await fetch('/api/portal/mark-synced', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...portalHeaders },
      body: JSON.stringify({ token: session.token, projectId }),
    });
    await fetchSessions();
  };

  const getShareUrl = (token: string) =>
    `${window.location.origin}/?portal=${encodeURIComponent(token)}`;

  const copyUrl = async (token: string) => {
    const url = getShareUrl(token);
    await navigator.clipboard.writeText(url).catch(() => undefined);
    setCopiedToken(token);
    window.setTimeout(() => setCopiedToken(null), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Client Approval Portal"
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-[#10131A] p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-[#FF7135]" />
              <h2 className="font-display text-lg font-semibold text-[#F7F5EE]">
                Client Approval Portal
              </h2>
            </div>
            <p className="mt-1 text-xs text-[#9A9E96]">
              Share curated requirements &amp; questions with {brief.clientName}. Internal
              scope risks, conflicts, and private notes remain hidden.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#9A9E96] hover:bg-white/5 hover:text-[#F7F5EE]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Configure Share Link */}
        <div className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-[#9A9E96]">Link Expiry</label>
              <select
                value={expiresInHours}
                onChange={(e) => setExpiresInHours(Number(e.target.value))}
                className="surface-well mt-1 w-full rounded-lg px-3 py-2 text-xs text-[#F7F5EE]"
              >
                <option value={24}>24 Hours</option>
                <option value={72}>3 Days (72h)</option>
                <option value={168}>7 Days</option>
                <option value={336}>14 Days</option>
              </select>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#0B0E14] px-3 py-2 text-xs">
              <span className="text-[#9A9E96]">Shared Requirements</span>
              <p className="mt-0.5 font-mono text-sm font-semibold text-[#FF7135]">
                {selectedReqIds.length} / {brief.confirmedRequirements.length}
              </p>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#0B0E14] px-3 py-2 text-xs">
              <span className="text-[#9A9E96]">Shared Questions</span>
              <p className="mt-0.5 font-mono text-sm font-semibold text-[#F7F5EE]">
                {selectedQuestionIds.length} / {brief.prioritisedQuestions.length}
              </p>
            </div>
          </div>

          <details className="rounded-xl border border-white/[0.07] bg-[#0C0F16] p-3.5 text-xs">
            <summary className="cursor-pointer font-medium text-[#F7F5EE]">
              Customize shared requirements, questions &amp; change proposals
            </summary>
            <div className="mt-3 space-y-3">
              <div>
                <p className="text-[11px] font-medium text-[#FF7135]">Requirements</p>
                <div className="mt-1.5 max-h-32 space-y-1 overflow-y-auto">
                  {brief.confirmedRequirements.map((r) => (
                    <label key={r.id} className="flex items-center gap-2 text-[#C9C5BC]">
                      <input
                        type="checkbox"
                        checked={selectedReqIds.includes(r.id)}
                        onChange={(e) =>
                          setSelectedReqIds((prev) =>
                            e.target.checked
                              ? [...prev, r.id]
                              : prev.filter((id) => id !== r.id)
                          )
                        }
                        className="accent-[#FF7135]"
                      />
                      <span className="truncate">
                        {r.reqCode || r.id}: {r.title}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-[11px] font-medium text-[#9EC1E6]">
                  Clarification Questions
                </p>
                <div className="mt-1.5 max-h-28 space-y-1 overflow-y-auto">
                  {brief.prioritisedQuestions.map((q) => (
                    <label key={q.id} className="flex items-center gap-2 text-[#C9C5BC]">
                      <input
                        type="checkbox"
                        checked={selectedQuestionIds.includes(q.id)}
                        onChange={(e) =>
                          setSelectedQuestionIds((prev) =>
                            e.target.checked
                              ? [...prev, q.id]
                              : prev.filter((id) => id !== q.id)
                          )
                        }
                        className="accent-[#FF7135]"
                      />
                      <span className="truncate">
                        [{q.priority}] {q.question}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {(brief.changeProposals || []).length > 0 && (
                <div>
                  <p className="text-[11px] font-medium text-[#FF7135]">
                    Scope Change Proposals
                  </p>
                  <div className="mt-1.5 space-y-1">
                    {(brief.changeProposals || []).map((c) => (
                      <label key={c.id} className="flex items-center gap-2 text-[#C9C5BC]">
                        <input
                          type="checkbox"
                          checked={selectedChangeIds.includes(c.id)}
                          onChange={(e) =>
                            setSelectedChangeIds((prev) =>
                              e.target.checked
                                ? [...prev, c.id]
                                : prev.filter((id) => id !== c.id)
                            )
                          }
                          className="accent-[#FF7135]"
                        />
                        <span className="truncate">{c.proposedChange}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </details>

          {error && <p className="text-xs text-red-300">{error}</p>}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={creating}
              onClick={handleCreate}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-4 py-2 text-xs font-semibold text-[#080908] hover:brightness-105 disabled:opacity-50"
            >
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Generate Secure Client Link
            </button>
          </div>
        </div>

        {/* Active & Historical Portal Sessions */}
        <div className="mt-6 border-t border-white/[0.08] pt-5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#9A9E96]">
              Share Links &amp; Client Responses
            </h3>
            <button
              type="button"
              onClick={fetchSessions}
              className="inline-flex items-center gap-1 text-xs text-[#FF7135] hover:underline"
            >
              <RefreshCw className="h-3 w-3" />
              Refresh
            </button>
          </div>

          {loading ? (
            <p className="py-4 text-xs text-[#9A9E96]">Loading portal links...</p>
          ) : sessions.length === 0 ? (
            <p className="py-4 text-xs text-[#9A9E96]">
              No client links generated yet for this project.
            </p>
          ) : (
            <div className="mt-3 space-y-3">
              {sessions.map((s) => {
                const expired = Date.now() >= new Date(s.expiresAt).getTime();
                const active = !s.revoked && !expired;
                return (
                  <div
                    key={s.token}
                    className="rounded-xl border border-white/[0.07] bg-[#0B0E14] p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                            s.revoked
                              ? 'bg-red-500/15 text-red-300'
                              : expired
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                          }`}
                        >
                          {s.revoked ? 'Revoked' : expired ? 'Expired' : 'Active'}
                        </span>
                        <span className="text-[#9A9E96]">
                          Expires {new Date(s.expiresAt).toLocaleDateString()}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {active && (
                          <>
                            <button
                              type="button"
                              onClick={() => copyUrl(s.token)}
                              className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-1 text-[11px] text-[#F7F5EE] hover:border-[#FF7135]/50"
                            >
                              {copiedToken === s.token ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-400" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  Copy Link
                                </>
                              )}
                            </button>
                            <a
                              href={getShareUrl(s.token)}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-white/10 px-2 py-1 text-[11px] text-[#FF7135] hover:border-[#FF7135]/50"
                            >
                              Open
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            <button
                              type="button"
                              onClick={() => handleRevoke(s.token)}
                              title="Revoke access"
                              className="rounded p-1 text-[#9A9E96] hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {s.submission && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                        <div>
                          <p className="text-[#F7F5EE]">
                            Response from <strong>{s.submission.reviewerName}</strong> ·{' '}
                            {s.submission.requirementDecisions.length} req reviews ·{' '}
                            {
                              s.submission.questionAnswers.filter((a) =>
                                a.answer.trim()
                              ).length
                            }{' '}
                            answers
                          </p>
                          {s.syncedToBriefAt && (
                            <p className="text-[10px] text-emerald-400">
                              Applied to brief on{' '}
                              {new Date(s.syncedToBriefAt).toLocaleString()}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSyncSubmission(s)}
                          className="rounded-lg bg-[#FF7135] px-3 py-1.5 text-[11px] font-semibold text-[#080908] hover:brightness-105"
                        >
                          Apply Feedback to Brief
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
