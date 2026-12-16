import { AlertTriangle, CheckCircle2, FileSearch, GitPullRequestArrow, Info } from 'lucide-react';
import type {
  ConfidenceTier,
  EvidenceVerificationStatus,
  RequirementClassification,
} from '../../types/clarivo.ts';

interface EvidenceBadgesProps {
  reqCode?: string;
  classification?: RequirementClassification;
  evidenceStatus?: EvidenceVerificationStatus;
  evidenceVerified?: boolean;
  interpretationConfidence?: ConfidenceTier;
  sourceDocument?: string;
}

export function EvidenceBadges({
  reqCode,
  classification,
  evidenceStatus,
  evidenceVerified,
  interpretationConfidence,
  sourceDocument,
}: EvidenceBadgesProps) {
  const resolvedStatus: EvidenceVerificationStatus | undefined =
    evidenceStatus ??
    (evidenceVerified === false
      ? 'unverified_needs_review'
      : evidenceVerified === true
        ? 'verified_verbatim'
        : classification !== 'Missing'
          ? 'verified_verbatim'
          : undefined);

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      {reqCode && (
        <span className="rounded border border-white/10 bg-[#050605] px-1.5 py-0.5 font-mono font-medium text-[#FF7135]">
          {reqCode}
        </span>
      )}

      {classification && (
        <span
          className={`rounded border px-1.5 py-0.5 font-medium ${
            classification === 'Explicit'
              ? 'border-[#FF7135]/35 bg-[#1B120E] text-[#FFB08E]'
              : classification === 'Missing'
                ? 'border-[#E07A5F]/35 bg-[#241514]/70 text-[#F2A18D]'
                : 'border-[#FF963D]/35 bg-[#1A1510] text-[#FFBC7A]'
          }`}
        >
          {classification}
        </span>
      )}

      {resolvedStatus && (
        <span
          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-medium ${
            resolvedStatus === 'verified_verbatim'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : resolvedStatus === 'paraphrase_matched'
                ? 'border-[#FF963D]/40 bg-[#FF963D]/10 text-[#FFB067]'
                : resolvedStatus === 'scope_change_derived'
                  ? 'border-[#B9F451]/40 bg-[#B9F451]/10 text-[#D0FF69]'
                  : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
          }`}
          title={
            resolvedStatus === 'verified_verbatim'
              ? 'Exact quotation verified verbatim in submitted source text.'
              : resolvedStatus === 'paraphrase_matched'
                ? 'Paraphrased requirement matched to a related passage in submitted source text (not an exact verbatim quote).'
                : resolvedStatus === 'scope_change_derived'
                  ? 'Derived from an accepted Scope Change Proposal during review, not extracted from initial client documents.'
                  : 'Source quote could not be matched in submitted client text — human verification required.'
          }
        >
          {resolvedStatus === 'verified_verbatim' ? (
            <CheckCircle2 className="h-3 w-3 shrink-0" />
          ) : resolvedStatus === 'paraphrase_matched' ? (
            <FileSearch className="h-3 w-3 shrink-0" />
          ) : resolvedStatus === 'scope_change_derived' ? (
            <GitPullRequestArrow className="h-3 w-3 shrink-0" />
          ) : (
            <AlertTriangle className="h-3 w-3 shrink-0" />
          )}
          {resolvedStatus === 'verified_verbatim'
            ? 'Verified Verbatim'
            : resolvedStatus === 'paraphrase_matched'
              ? 'Paraphrase Matched'
              : resolvedStatus === 'scope_change_derived'
                ? 'Scope Change Derived'
                : 'Unverified · Human Review'}
        </span>
      )}

      {interpretationConfidence && (
        <span
          className="inline-flex items-center gap-1 rounded border border-white/10 bg-[#11130F] px-1.5 py-0.5 text-[#A3ACBD]"
          title="Model-estimated confidence indicator (heuristic assessment adjusted by source grounding, not a calibrated statistical probability)."
        >
          <Info className="h-3 w-3 shrink-0 text-[#FF7135]" />
          Model-est. confidence:{' '}
          <span
            className={
              interpretationConfidence === 'High'
                ? 'font-medium text-[#F1EEE7]'
                : interpretationConfidence === 'Medium'
                  ? 'font-medium text-[#FF7135]'
                  : 'font-medium text-[#E07A5F]'
            }
          >
            {interpretationConfidence}
          </span>
        </span>
      )}

      {sourceDocument && (
        <span className="rounded border border-white/10 bg-[#050605] px-1.5 py-0.5 text-[#9A9E96]">
          Source: {sourceDocument}
        </span>
      )}
    </div>
  );
}
