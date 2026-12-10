import type { AnalysisBrief, ReadinessBreakdown } from '../types/clarivo.ts';

export interface LiveReadinessState {
  baseScore: number;
  adjustedScore: number;
  delta: number;
  verdict: string;
  breakdown: ReadinessBreakdown;
  reasons: string[];
}

function clamp(val: number): number {
  return Math.max(0, Math.min(100, Math.round(val)));
}

export function computeLiveReadiness(brief: AnalysisBrief): LiveReadinessState {
  const baseScore = clamp(brief.readinessIndex);

  const totalConfirmed = brief.confirmedRequirements.length;
  const approvedConfirmed = brief.confirmedRequirements.filter(
    (r) => r.status === 'approved'
  ).length;
  const confirmedRatio =
    totalConfirmed > 0 ? approvedConfirmed / totalConfirmed : 0;

  const totalAmbiguous = brief.ambiguousRequirements.length;
  const resolvedAmbiguous = brief.ambiguousRequirements.filter(
    (a) => a.status === 'approved' || a.status === 'rejected'
  ).length;
  const ambiguousRatio =
    totalAmbiguous > 0 ? resolvedAmbiguous / totalAmbiguous : 1;

  const totalMissing = brief.missingRequirements.length;
  const resolvedMissing = brief.missingRequirements.filter(
    (m) => m.status === 'approved' || m.status === 'rejected'
  ).length;
  const missingRatio = totalMissing > 0 ? resolvedMissing / totalMissing : 1;

  const activeQuestions = brief.prioritisedQuestions.filter(
    (q) => q.status !== 'rejected'
  );
  const answeredQuestions = activeQuestions.filter(
    (q) => Boolean(q.answerNotes && q.answerNotes.trim().length > 0)
  ).length;
  const questionsRatio =
    activeQuestions.length > 0 ? answeredQuestions / activeQuestions.length : 1;

  const totalRisks = brief.scopeRisks.length;
  const reviewedRisks = brief.scopeRisks.filter(
    (r) => r.status === 'approved' || r.status === 'rejected'
  ).length;
  const risksRatio = totalRisks > 0 ? reviewedRisks / totalRisks : 1;

  const conflicts = brief.conflicts || [];
  const unresolvedConflicts = conflicts.filter(
    (c) =>
      c.resolutionStatus === 'unresolved' ||
      c.resolutionStatus === 'genuine_conflict' ||
      c.resolutionStatus === 'clarification_requested'
  );
  const resolvedConflictsCount = conflicts.length - unresolvedConflicts.length;

  const changeProposals = brief.changeProposals || [];
  const pendingChanges = changeProposals.filter(
    (p) => p.status === 'pending' || p.status === 'clarification_requested'
  );
  const handledChangesCount = changeProposals.length - pendingChanges.length;

  const totalDeliverables = brief.functionalDeliverables.length;
  const completedDeliverables = brief.functionalDeliverables.filter(
    (d) => d.completed
  ).length;
  const deliverablesRatio =
    totalDeliverables > 0 ? completedDeliverables / totalDeliverables : 0;

  const hasAnyResolution =
    approvedConfirmed > 0 ||
    resolvedAmbiguous > 0 ||
    resolvedMissing > 0 ||
    answeredQuestions > 0 ||
    reviewedRisks > 0 ||
    resolvedConflictsCount > 0 ||
    handledChangesCount > 0 ||
    completedDeliverables > 0;

  const reasons: string[] = [];
  let boost = 0;

  if (hasAnyResolution) {
    const confPts = Math.round(confirmedRatio * 7);
    if (confPts > 0) {
      boost += confPts;
      reasons.push(
        `+${confPts} pts: ${approvedConfirmed}/${totalConfirmed} confirmed requirements approved`
      );
    }

    if (totalAmbiguous > 0 && resolvedAmbiguous > 0) {
      const ambPts = Math.round(ambiguousRatio * 10);
      boost += ambPts;
      reasons.push(
        `+${ambPts} pts: ${resolvedAmbiguous}/${totalAmbiguous} ambiguous requirements resolved`
      );
    }

    if (totalMissing > 0 && resolvedMissing > 0) {
      const missPts = Math.round(missingRatio * 6);
      boost += missPts;
      reasons.push(
        `+${missPts} pts: ${resolvedMissing}/${totalMissing} missing specs addressed`
      );
    }

    if (activeQuestions.length > 0 && answeredQuestions > 0) {
      const qPts = Math.round(questionsRatio * 9);
      boost += qPts;
      reasons.push(
        `+${qPts} pts: ${answeredQuestions}/${activeQuestions.length} client questions answered`
      );
    }

    if (totalRisks > 0 && reviewedRisks > 0) {
      const riskPts = Math.round(risksRatio * 4);
      boost += riskPts;
      reasons.push(
        `+${riskPts} pts: ${reviewedRisks}/${totalRisks} scope risks reviewed`
      );
    }

    if (conflicts.length > 0 && resolvedConflictsCount > 0) {
      const confResPts = Math.round((resolvedConflictsCount / conflicts.length) * 5);
      if (confResPts > 0) {
        boost += confResPts;
        reasons.push(
          `+${confResPts} pts: ${resolvedConflictsCount}/${conflicts.length} conflicts resolved/dismissed`
        );
      }
    }

    if (changeProposals.length > 0 && handledChangesCount > 0) {
      const chgPts = Math.round((handledChangesCount / changeProposals.length) * 3);
      if (chgPts > 0) {
        boost += chgPts;
        reasons.push(
          `+${chgPts} pts: ${handledChangesCount}/${changeProposals.length} scope changes decided`
        );
      }
    }

    if (completedDeliverables > 0) {
      const delPts = Math.round(deliverablesRatio * 4);
      if (delPts > 0) {
        boost += delPts;
        reasons.push(
          `+${delPts} pts: ${completedDeliverables}/${totalDeliverables} deliverables completed`
        );
      }
    }
  }

  let penalty = 0;
  if (unresolvedConflicts.length > 0) {
    const conflictPenalty = Math.min(8, unresolvedConflicts.length * 3);
    penalty += conflictPenalty;
    reasons.push(
      `-${conflictPenalty} pts: ${unresolvedConflicts.length} unresolved conflict${unresolvedConflicts.length > 1 ? 's' : ''}`
    );
  }
  if (pendingChanges.length > 0) {
    const changePenalty = Math.min(6, pendingChanges.length * 2);
    penalty += changePenalty;
    reasons.push(
      `-${changePenalty} pts: ${pendingChanges.length} pending scope change proposal${pendingChanges.length > 1 ? 's' : ''}`
    );
  }

  if (reasons.length === 0) {
    reasons.push('Baseline AI readiness score — approve requirements or answer questions to update.');
  }

  const adjustedScore = clamp(Math.min(98, baseScore + boost - penalty));
  const delta = adjustedScore - baseScore;

  const clarityBoost = hasAnyResolution
    ? Math.round((totalAmbiguous > 0 ? ambiguousRatio * 14 : 0) + questionsRatio * 10)
    : 0;
  const completenessBoost = hasAnyResolution
    ? Math.round((totalMissing > 0 ? missingRatio * 14 : 0) + questionsRatio * 8)
    : 0;
  const feasibilityBoost = hasAnyResolution
    ? Math.round(risksRatio * 10 + confirmedRatio * 6) - Math.min(8, unresolvedConflicts.length * 3)
    : -Math.min(8, unresolvedConflicts.length * 3);
  const alignmentBoost = hasAnyResolution
    ? Math.round(confirmedRatio * 12 + questionsRatio * 8) - Math.min(6, pendingChanges.length * 2)
    : -Math.min(6, pendingChanges.length * 2);

  const breakdown: ReadinessBreakdown = {
    clarity: clamp(Math.min(98, brief.readinessBreakdown.clarity + clarityBoost)),
    completeness: clamp(
      Math.min(98, brief.readinessBreakdown.completeness + completenessBoost)
    ),
    feasibility: clamp(
      Math.min(98, brief.readinessBreakdown.feasibility + feasibilityBoost)
    ),
    alignment: clamp(
      Math.min(98, brief.readinessBreakdown.alignment + alignmentBoost)
    ),
  };

  let verdict = brief.readinessVerdict;
  if (Math.abs(delta) >= 3) {
    if (adjustedScore >= 80) verdict = 'Ready for Scoping';
    else if (adjustedScore >= 65) verdict = 'Conditionally Ready';
    else if (adjustedScore >= 45) verdict = 'Needs Clarification';
    else verdict = 'Discovery Required';
  }

  return {
    baseScore,
    adjustedScore,
    delta,
    verdict,
    breakdown,
    reasons,
  };
}
