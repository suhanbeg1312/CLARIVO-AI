import type {
  AnalysisBrief,
  BriefConflict,
  ConfidenceTier,
  EvidenceVerificationStatus,
  ProjectSuggestion,
  RequirementClassification,
} from '../types/clarivo.ts';

function findSourceDocumentForQuote(
  quote: string,
  rawInput?: string
): string | undefined {
  if (!rawInput || !quote) return undefined;
  const markerRegex = /=== SOURCE DOCUMENT:\s*(.+?)\s*===/g;
  const markers: { name: string; start: number }[] = [];
  let match: RegExpExecArray | null;
  while ((match = markerRegex.exec(rawInput)) !== null) {
    markers.push({ name: match[1].trim(), start: match.index + match[0].length });
  }
  if (markers.length === 0) return undefined;

  const normQuote = normalizeForMatch(quote);
  if (normQuote.length < 6) return undefined;

  for (let i = 0; i < markers.length; i++) {
    const end = i + 1 < markers.length ? markers[i + 1].start : rawInput.length;
    const chunk = rawInput.slice(markers[i].start, end);
    if (verifyQuoteMatch(quote, chunk) !== 'none') {
      return markers[i].name;
    }
  }
  return undefined;
}

function buildDefaultSuggestions(brief: AnalysisBrief): ProjectSuggestion[] {
  const suggestions: ProjectSuggestion[] = [];
  const openP0 = brief.prioritisedQuestions.filter(
    (q) => q.priority === 'P0' && q.status !== 'rejected' && !q.answerNotes?.trim()
  );
  if (openP0.length > 0) {
    suggestions.push({
      id: 'sug-p0-clarify',
      title: `Resolve ${openP0.length} blocking P0 clarification question${openP0.length > 1 ? 's' : ''}`,
      rationale: `Start with "${openP0[0].question.slice(0, 110)}" before committing engineering estimates.`,
      category: 'clarification',
      priority: 'High',
      status: 'open',
    });
  }

  const unresolvedConflicts = (brief.conflicts || []).filter(
    (c) => c.resolutionStatus === 'unresolved' || c.resolutionStatus === 'genuine_conflict'
  );
  if (unresolvedConflicts.length > 0) {
    suggestions.push({
      id: 'sug-conflicts',
      title: `Adjudicate ${unresolvedConflicts.length} conflicting requirement constraint${unresolvedConflicts.length > 1 ? 's' : ''}`,
      rationale: `"${unresolvedConflicts[0].title}" requires stakeholder alignment before architecture lock.`,
      category: 'risk',
      priority: 'High',
      status: 'open',
    });
  }

  const highMissing = brief.missingRequirements.filter(
    (m) => m.impact === 'High' && m.status === 'pending'
  );
  if (highMissing.length > 0) {
    suggestions.push({
      id: 'sug-missing-specs',
      title: `Confirm ${highMissing.length} high-impact omitted technical specification${highMissing.length > 1 ? 's' : ''}`,
      rationale: `Address "${highMissing[0].title}" in architecture discovery to avoid mid-sprint rework.`,
      category: 'architecture',
      priority: 'High',
      status: 'open',
    });
  }

  if ((brief.testCases || []).length === 0 && brief.confirmedRequirements.length > 0) {
    suggestions.push({
      id: 'sug-qa-tests',
      title: 'Generate acceptance criteria & QA test drafts',
      rationale: 'Convert approved must-have requirements into verifiable QA draft test cases.',
      category: 'qa',
      priority: 'Medium',
      status: 'open',
    });
  }

  return suggestions;
}

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function verifyQuoteMatch(
  quote: string,
  rawInput: string
): 'verbatim' | 'paraphrase' | 'none' {
  const normQuote = normalizeForMatch(quote);
  if (normQuote.length < 6) return 'none';
  const normSource = normalizeForMatch(rawInput);
  if (normSource.includes(normQuote)) return 'verbatim';

  const words = normQuote
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  if (words.length < 3) return 'none';

  const sentences = rawInput
    .split(/[\n.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);

  for (const sentence of sentences) {
    const normSent = normalizeForMatch(sentence);
    const hits = words.filter((w) => normSent.includes(w)).length;
    if (hits / words.length >= 0.8) {
      return 'paraphrase';
    }
  }

  return 'none';
}

export function isQuoteInSource(quote: string, rawInput: string): boolean {
  return verifyQuoteMatch(quote, rawInput) !== 'none';
}

function findBestMatchingExcerpt(
  textHints: string[],
  rawInput: string
): string | null {
  const hintTokens = normalizeForMatch(textHints.join(' '))
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4);

  if (hintTokens.length === 0) return null;

  const segments = rawInput
    .split(/[\n.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 15);

  let bestSegment: string | null = null;
  let bestScore = 0;

  for (const segment of segments) {
    const normSeg = normalizeForMatch(segment);
    const hits = hintTokens.filter((t) => normSeg.includes(t)).length;
    const score = hits / Math.min(hintTokens.length, 8);
    if (score > bestScore && hits >= 2) {
      bestScore = score;
      bestSegment = segment;
    }
  }

  return bestScore >= 0.35 ? bestSegment : null;
}

function downgradeConfidenceOnUnverified(
  confidence: ConfidenceTier | undefined
): ConfidenceTier {
  if (!confidence || confidence === 'High') return 'Low';
  return 'Low';
}

function toEvidenceStatus(
  match: 'verbatim' | 'paraphrase' | 'none'
): EvidenceVerificationStatus {
  if (match === 'verbatim') return 'verified_verbatim';
  if (match === 'paraphrase') return 'paraphrase_matched';
  return 'unverified_needs_review';
}

export function groundConflictsEvidence(
  conflicts: BriefConflict[],
  rawInput: string
): BriefConflict[] {
  return conflicts.map((conflict) => {
    const matchA = verifyQuoteMatch(conflict.quoteA, rawInput);
    const matchB = verifyQuoteMatch(conflict.quoteB, rawInput);

    let resolvedQuoteA = conflict.quoteA;
    let verifiedA = matchA !== 'none';
    if (!verifiedA) {
      const matchedA = findBestMatchingExcerpt(
        [conflict.statementA, conflict.quoteA],
        rawInput
      );
      if (matchedA) {
        resolvedQuoteA = matchedA;
        verifiedA = true;
      }
    }

    let resolvedQuoteB = conflict.quoteB;
    let verifiedB = matchB !== 'none';
    if (!verifiedB) {
      const matchedB = findBestMatchingExcerpt(
        [conflict.statementB, conflict.quoteB],
        rawInput
      );
      if (matchedB) {
        resolvedQuoteB = matchedB;
        verifiedB = true;
      }
    }

    return {
      ...conflict,
      quoteA: resolvedQuoteA,
      quoteAVerified: verifiedA,
      quoteB: resolvedQuoteB,
      quoteBVerified: verifiedB,
    };
  });
}

/**
 * Deterministic REQ-001..REQ-N assignment + evidence metadata hydration
 * safe for legacy saved projects that predate CLARIVO 2.0 fields.
 */
export function hydrateLegacyBriefMetadata(
  brief: AnalysisBrief,
  rawInput?: string
): AnalysisBrief {
  let reqCounter = 1;
  const nextCode = () => `REQ-${String(reqCounter++).padStart(3, '0')}`;

  const confirmed = brief.confirmedRequirements.map((req) => {
    const code = req.reqCode || nextCode();
    let evidenceStatus = req.evidenceStatus;
    let evidenceVerified = req.evidenceVerified;
    if (!evidenceStatus && rawInput) {
      const m = verifyQuoteMatch(req.evidenceQuote, rawInput);
      evidenceStatus = toEvidenceStatus(m);
      evidenceVerified = m !== 'none';
    } else if (!evidenceStatus) {
      evidenceStatus =
        req.evidenceVerified === false
          ? 'unverified_needs_review'
          : 'verified_verbatim';
    }

    const resolvedSourceDoc =
      req.sourceDocument || findSourceDocumentForQuote(req.evidenceQuote, rawInput);

    return {
      ...req,
      reqCode: code,
      evidenceVerified: evidenceVerified ?? evidenceStatus !== 'unverified_needs_review',
      evidenceStatus,
      ...(resolvedSourceDoc ? { sourceDocument: resolvedSourceDoc } : {}),
      classification:
        req.classification ||
        (evidenceStatus === 'verified_verbatim' ? 'Explicit' : 'Inferred'),
      interpretationConfidence:
        evidenceStatus === 'unverified_needs_review'
          ? downgradeConfidenceOnUnverified(req.interpretationConfidence)
          : req.interpretationConfidence ||
            (evidenceStatus === 'verified_verbatim' ? 'High' : 'Medium'),
    };
  });

  const ambiguous = brief.ambiguousRequirements.map((amb) => {
    const code = amb.reqCode || nextCode();
    let evidenceStatus = amb.evidenceStatus;
    let evidenceVerified = amb.evidenceVerified;
    if (!evidenceStatus && rawInput) {
      const m = verifyQuoteMatch(amb.evidenceQuote, rawInput);
      evidenceStatus = toEvidenceStatus(m);
      evidenceVerified = m !== 'none';
    } else if (!evidenceStatus) {
      evidenceStatus =
        amb.evidenceVerified === false
          ? 'unverified_needs_review'
          : amb.evidenceVerified === true
            ? 'verified_verbatim'
            : 'paraphrase_matched';
    }

    const resolvedSourceDoc =
      amb.sourceDocument || findSourceDocumentForQuote(amb.evidenceQuote, rawInput);

    return {
      ...amb,
      reqCode: code,
      evidenceVerified: evidenceVerified ?? evidenceStatus !== 'unverified_needs_review',
      evidenceStatus,
      ...(resolvedSourceDoc ? { sourceDocument: resolvedSourceDoc } : {}),
      classification: amb.classification || 'Inferred',
      interpretationConfidence:
        amb.interpretationConfidence ||
        (evidenceStatus === 'unverified_needs_review' ? 'Low' : 'Medium'),
    };
  });

  const missing = brief.missingRequirements.map((miss) => ({
    ...miss,
    reqCode: miss.reqCode || nextCode(),
    classification: miss.classification || ('Missing' as const),
    interpretationConfidence: miss.interpretationConfidence || ('Medium' as const),
  }));

  const hydratedBase: AnalysisBrief = {
    ...brief,
    confirmedRequirements: confirmed,
    ambiguousRequirements: ambiguous,
    missingRequirements: missing,
    conflicts: brief.conflicts || [],
    changeProposals: brief.changeProposals || [],
    dependencies: brief.dependencies || [],
    testCases: (brief.testCases || []).map((tc, idx) => ({
      ...tc,
      testCaseCode: tc.testCaseCode || `TEST-${String(idx + 1).padStart(3, '0')}`,
      aiGenerated: true as const,
      executionStatus: 'not_executed' as const,
    })),
    documents: brief.documents || [],
    suggestions:
      brief.suggestions && brief.suggestions.length > 0
        ? brief.suggestions
        : buildDefaultSuggestions(brief),
  };

  return hydratedBase;
}

/**
 * Server-side evidence grounding pass:
 * - Verifies verbatim/paraphrase source quotes against rawInput.
 * - Flags unverified items for human review rather than claiming AI verification.
 * - Assigns deterministic REQ-xxx IDs and reliable classification/confidence indicators.
 */
export function groundBriefEvidence(
  brief: AnalysisBrief,
  rawInput: string
): AnalysisBrief {
  const groundedConfirmed: AnalysisBrief['confirmedRequirements'] = [];
  const promotedToMissing: AnalysisBrief['missingRequirements'] = [];

  for (const req of brief.confirmedRequirements) {
    const directMatch = verifyQuoteMatch(req.evidenceQuote, rawInput);
    if (directMatch !== 'none') {
      const status = toEvidenceStatus(directMatch);
      groundedConfirmed.push({
        ...req,
        evidenceVerified: true,
        evidenceStatus: status,
        classification:
          req.classification ||
          (directMatch === 'verbatim' ? 'Explicit' : 'Inferred'),
        interpretationConfidence:
          req.interpretationConfidence ||
          (directMatch === 'verbatim' ? 'High' : 'Medium'),
      });
      continue;
    }

    const matchedExcerpt = findBestMatchingExcerpt(
      [req.title, req.description, req.evidenceQuote],
      rawInput
    );

    if (matchedExcerpt) {
      groundedConfirmed.push({
        ...req,
        evidenceQuote: matchedExcerpt,
        evidenceVerified: true,
        evidenceStatus: 'paraphrase_matched',
        classification: req.classification || 'Inferred',
        interpretationConfidence:
          req.interpretationConfidence === 'High'
            ? 'Medium'
            : req.interpretationConfidence || 'Medium',
      });
    } else {
      // Never invent client-confirmed requirements without source support
      promotedToMissing.push({
        id: `miss-unverified-${req.id}`,
        title: req.title,
        description: req.description,
        rationale:
          'Source quote could not be matched verbatim in the submitted client text; flagged as missing/unverified for human review.',
        impact: req.priority === 'Must-Have' ? 'High' : 'Medium',
        category: req.category,
        classification: 'Missing',
        interpretationConfidence: 'Low',
        status: 'pending',
      });
    }
  }

  const groundedAmbiguous = brief.ambiguousRequirements.map((amb) => {
    const directMatch = verifyQuoteMatch(amb.evidenceQuote, rawInput);
    if (directMatch !== 'none') {
      return {
        ...amb,
        evidenceVerified: true,
        evidenceStatus: toEvidenceStatus(directMatch),
        classification: amb.classification || ('Inferred' as const),
        interpretationConfidence: amb.interpretationConfidence || ('Medium' as const),
      };
    }
    const matched = findBestMatchingExcerpt(
      [amb.title, amb.evidenceQuote],
      rawInput
    );
    if (matched) {
      return {
        ...amb,
        evidenceQuote: matched,
        evidenceVerified: true,
        evidenceStatus: 'paraphrase_matched' as const,
        classification: amb.classification || ('Inferred' as const),
        interpretationConfidence: 'Medium' as const,
      };
    }
    return {
      ...amb,
      evidenceVerified: false,
      evidenceStatus: 'unverified_needs_review' as const,
      classification: amb.classification || ('Inferred' as const),
      interpretationConfidence: 'Low' as const,
    };
  });

  const groundedMissing = [...brief.missingRequirements, ...promotedToMissing].map(
    (miss) => ({
      ...miss,
      classification: 'Missing' as const,
      interpretationConfidence: miss.interpretationConfidence || ('Medium' as const),
    })
  );

  const groundedRisks = brief.scopeRisks.map((risk) => {
    const directMatch = verifyQuoteMatch(risk.evidenceQuote, rawInput);
    if (directMatch !== 'none') {
      return {
        ...risk,
        evidenceVerified: true,
        evidenceStatus: toEvidenceStatus(directMatch),
      };
    }
    const matched = findBestMatchingExcerpt(
      [risk.title, risk.evidenceQuote],
      rawInput
    );
    return matched
      ? {
          ...risk,
          evidenceQuote: matched,
          evidenceVerified: true,
          evidenceStatus: 'paraphrase_matched' as const,
        }
      : {
          ...risk,
          evidenceVerified: false,
          evidenceStatus: 'unverified_needs_review' as const,
        };
  });

  const groundedConflicts = groundConflictsEvidence(
    brief.conflicts || [],
    rawInput
  );

  return hydrateLegacyBriefMetadata(
    {
      ...brief,
      projectObjectives:
        brief.projectObjectives.length > 0
          ? brief.projectObjectives
          : [
              `Deliver ${brief.projectTitle} aligned with ${brief.clientName}'s stated workflow goals.`,
              'Resolve high-priority ambiguities before committing to final implementation estimates.',
              'Establish verifiable phase-by-phase deliverables and acceptance criteria.',
            ],
      confirmedRequirements: groundedConfirmed,
      ambiguousRequirements: groundedAmbiguous,
      missingRequirements: groundedMissing,
      scopeRisks: groundedRisks,
      conflicts: groundedConflicts,
      changeProposals: brief.changeProposals || [],
      dependencies: brief.dependencies || [],
      testCases: brief.testCases || [],
      documents: brief.documents || [],
      suggestions: brief.suggestions || [],
    },
    rawInput
  );
}
