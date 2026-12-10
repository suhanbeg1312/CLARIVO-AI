import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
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
  const resolvedStatus: EvidenceVerificationStatus =
    evidenceStatus ??
    (evidenceVerified === false ? 'unverified_needs_review' : 'verified_verbatim');

  const isVerified = resolvedStatus !== 'unverified_needs_review';

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
      {reqCode && (
        <span className="rounded border border-white/10 bg-[#0D1017] px-1.5 py-0.5 font-mono font-medium text-[#D6B87C]">
          {reqCode}
        </span>
      )}

      {classification && (
        <span
          className={`rounded border px-1.5 py-0.5 font-medium ${
            classification === 'Explicit'
              ? 'border-[#6E91B8]/35 bg-[#101A2B]/80 text-[#9EC1E6]'
              : classification === 'Missing'
                ? 'border-[#E07A5F]/35 bg-[#241514]/70 text-[#F2A18D]'
                : 'border-[#9B91C8]/35 bg-[#191628]/70 text-[#C4BCEB]'
          }`}
        >
          {classification}
        </span>
      )}

      {classification !== 'Missing' && (
        <span
          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-medium ${
            resolvedStatus === 'verified_verbatim'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : resolvedStatus === 'paraphrase_matched'
                ? 'border-[#6E91B8]/35 bg-[#101A2B]/80 text-[#9EC1E6]'
                : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
          }`}
          title={
            isVerified
              ? 'Quote matched against the submitted source text.'
              : 'Source quote could not be matched verbatim — human verification required.'
          }
        >
          {isVerified ? (
            <CheckCircle2 className="h-3 w-3 shrink-0" />
          ) : (
            <AlertTriangle className="h-3 w-3 shrink-0" />
          )}
          {resolvedStatus === 'verified_verbatim'
            ? 'Verified Quote'
            : resolvedStatus === 'paraphrase_matched'
              ? 'Source Matched'
              : 'Unverified · Human Review'}
        </span>
      )}

      {interpretationConfidence && (
        <span
          className="inline-flex items-center gap-1 rounded border border-white/10 bg-[#12151D] px-1.5 py-0.5 text-[#A3ACBD]"
          title="Model-estimated confidence indicator (heuristic assessment, not a calibrated statistical probability)."
        >
          <Info className="h-3 w-3 shrink-0 text-[#6E91B8]" />
          Model-est. confidence:{' '}
          <span
            className={
              interpretationConfidence === 'High'
                ? 'font-medium text-[#F1EEE7]'
                : interpretationConfidence === 'Medium'
                  ? 'font-medium text-[#D6B87C]'
                  : 'font-medium text-[#E07A5F]'
            }
          >
            {interpretationConfidence}
          </span>
        </span>
      )}

      {sourceDocument && (
        <span className="rounded border border-white/10 bg-[#0D1017] px-1.5 py-0.5 text-[#9BA1AC]">
          Source: {sourceDocument}
        </span>
      )}
    </div>
  );
}
