import type {
  AnalysisBrief,
  BriefConflict,
  ConfidenceTier,
  EvidenceVerificationStatus,
  ProjectSuggestion,
  RequirementClassification,
  SourceDocumentMeta,
} from '../types/clarivo.ts';

interface SourceDocSection {
  name: string;
  headerStart: number;
  contentStart: number;
  end: number;
  text: string;
}

export function extractSourceDocumentSections(rawInput: string): {
  pastedNotes: string;
  docSections: SourceDocSection[];
} {
  if (!rawInput) return { pastedNotes: '', docSections: [] };
  const markerRegex = /=== SOURCE DOCUMENT:\s*(.+?)\s*===/g;
  const markers: { name: string; headerStart: number; contentStart: number }[] = [];
  let match: RegExpExecArray | null;
  while ((match = markerRegex.exec(rawInput)) !== null) {
    markers.push({
      name: match[1].trim(),
      headerStart: match.index,
      contentStart: match.index + match[0].length,
    });
  }

  if (markers.length === 0) {
    return { pastedNotes: rawInput, docSections: [] };
  }

  const preamble = rawInput.slice(0, markers[0].headerStart).trim();
  const pastedParts: string[] = preamble ? [preamble] : [];
  const docSections: SourceDocSection[] = [];

  for (let i = 0; i < markers.length; i++) {
    const end = i + 1 < markers.length ? markers[i + 1].headerStart : rawInput.length;
    const text = rawInput.slice(markers[i].contentStart, end).trim();
    if (markers[i].name.toLowerCase() === 'pasted notes') {
      if (text) pastedParts.push(text);
    } else {
      docSections.push({
        name: markers[i].name,
        headerStart: markers[i].headerStart,
        contentStart: markers[i].contentStart,
        end,
        text,
      });
    }
  }

  return {
    pastedNotes: pastedParts.join('\n\n'),
    docSections,
  };
}

export function reconstructDocumentsFromRawInput(
  rawInput?: string,
  existingDocs: SourceDocumentMeta[] = []
): SourceDocumentMeta[] {
  if (!rawInput) return existingDocs;
  const { docSections } = extractSourceDocumentSections(rawInput);
  if (docSections.length === 0) return existingDocs;

  const existingByName = new Map(
    existingDocs.map((d) => [d.name.toLowerCase(), d])
  );
  const result: SourceDocumentMeta[] = [...existingDocs];
  const seenNames = new Set(existingDocs.map((d) => d.name.toLowerCase()));

  docSections.forEach((sec, idx) => {
    const key = sec.name.toLowerCase();
    if (seenNames.has(key) || existingByName.has(key)) return;
    seenNames.add(key);
    const extMatch = /\.([a-z0-9]+)$/i.exec(sec.name);
    const format = extMatch ? extMatch[1].toUpperCase() : 'TEXT';
    result.push({
      id: `doc-recovered-${idx + 1}-${sec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      name: sec.name,
      format,
      charCount: sec.text.length,
      uploadedAt: new Date().toISOString(),
    });
  });

  return result;
}

export function findSourceDocumentForQuote(
  quote: string,
  rawInput?: string
): string | undefined {
  if (!rawInput || !quote) return undefined;
  const markerRegex = /=== SOURCE DOCUMENT:\s*(.+?)\s*===/g;
  const markers: { name: string; headerStart: number; contentStart: number }[] = [];
  let match: RegExpExecArray | null;
  while ((match = markerRegex.exec(rawInput)) !== null) {
    markers.push({
      name: match[1].trim(),
      headerStart: match.index,
      contentStart: match.index + match[0].length,
    });
  }
  if (markers.length === 0) return undefined;

  const normQuote = normalizeForMatch(quote);
  if (normQuote.length < 6) return undefined;

  for (let i = 0; i < markers.length; i++) {
    const end = i + 1 < markers.length ? markers[i + 1].headerStart : rawInput.length;
    const chunk = rawInput.slice(markers[i].contentStart, end);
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

export interface SourceHighlightSpan {
  start: number;
  end: number;
  matchType: 'verbatim' | 'paraphrase';
  matchedText: string;
}

/**
 * Finds the exact character range in `rawInput` to highlight for a quote.
 * Handles exact case-insensitive substrings, whitespace/smart-quote differences,
 * and paraphrase-matched sentences via token overlap ranking.
 */
export function findHighlightSpanInSource(
  rawInput: string,
  quote: string | null | undefined
): SourceHighlightSpan | null {
  const trimmed = quote?.trim() ?? '';
  if (!rawInput || trimmed.length < 4) return null;

  // 1. Exact case-insensitive substring
  const directIdx = rawInput.toLowerCase().indexOf(trimmed.toLowerCase());
  if (directIdx >= 0) {
    return {
      start: directIdx,
      end: directIdx + trimmed.length,
      matchType: 'verbatim',
      matchedText: rawInput.slice(directIdx, directIdx + trimmed.length),
    };
  }

  // 2. Whitespace & smart-quote flexible verbatim regex
  const rawTokens = trimmed
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) =>
      tok
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/'/g, "['\u2018\u2019]")
        .replace(/"/g, '["\u201C\u201D]')
    );

  if (rawTokens.length >= 2) {
    try {
      const flexibleRegex = new RegExp(rawTokens.join('\\s+'), 'i');
      const found = flexibleRegex.exec(rawInput);
      if (found) {
        return {
          start: found.index,
          end: found.index + found[0].length,
          matchType: 'verbatim',
          matchedText: found[0],
        };
      }
    } catch {
      // Fall through to paraphrase span search
    }
  }

  // 3. Paraphrase-matched best source sentence span
  const quoteWords = normalizeForMatch(trimmed)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  if (quoteWords.length < 2) return null;

  const spanRegex = /[^\n.!?]+/g;
  let spanMatch: RegExpExecArray | null;
  let bestSpan: { start: number; end: number; text: string; score: number } | null = null;

  while ((spanMatch = spanRegex.exec(rawInput)) !== null) {
    const rawSegment = spanMatch[0];
    const leadingTrim = rawSegment.length - rawSegment.trimStart().length;
    const trimmedSegment = rawSegment.trim();
    if (trimmedSegment.length < 12) continue;
    if (/^===\s*SOURCE DOCUMENT:/i.test(trimmedSegment)) continue;

    const normSeg = normalizeForMatch(trimmedSegment);
    const hits = quoteWords.filter((w) => normSeg.includes(w)).length;
    if (hits < 2) continue;

    const ratioAll = hits / quoteWords.length;
    const ratioCapped = hits / Math.min(quoteWords.length, 8);
    if (ratioAll < 0.8 && ratioCapped < 0.35) continue;

    // Combine full coverage + capped density + slight penalty for overly long lines
    const score = ratioAll * 0.65 + ratioCapped * 0.35 - Math.min(0.05, trimmedSegment.length / 8000);
    if (!bestSpan || score > bestSpan.score) {
      const start = spanMatch.index + leadingTrim;
      bestSpan = {
        start,
        end: start + trimmedSegment.length,
        text: trimmedSegment,
        score,
      };
    }
  }

  if (!bestSpan) return null;

  return {
    start: bestSpan.start,
    end: bestSpan.end,
    matchType: 'paraphrase',
    matchedText: bestSpan.text,
  };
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
    .filter((s) => s.length >= 15 && !/^===\s*SOURCE DOCUMENT:/i.test(s));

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

export interface EditedEvidenceEvaluation {
  evidenceQuote: string;
  evidenceVerified: boolean;
  evidenceStatus: EvidenceVerificationStatus;
  interpretationConfidence: ConfidenceTier;
  classification?: RequirementClassification;
  sourceDocument?: string;
}

/**
 * Re-evaluates a user-edited evidence quotation against rawInput.
 * Never retains a previous verified status when verification drops or quote changes.
 */
export function evaluateEditedEvidence(
  nextQuote: string,
  rawInput: string,
  options: {
    kind: 'confirmed' | 'ambiguous' | 'missing' | 'risk';
    previousSourceDocument?: string;
  }
): EditedEvidenceEvaluation {
  const trimmedQuote = nextQuote.trim();
  const match = rawInput ? verifyQuoteMatch(trimmedQuote, rawInput) : 'none';
  const evidenceStatus = toEvidenceStatus(match);
  const evidenceVerified = match !== 'none';
  const matchedDoc = rawInput
    ? findSourceDocumentForQuote(trimmedQuote, rawInput)
    : undefined;
  const sourceDocument = matchedDoc ?? options.previousSourceDocument;

  let interpretationConfidence: ConfidenceTier;
  if (match === 'none') {
    interpretationConfidence = 'Low';
  } else if (match === 'paraphrase') {
    interpretationConfidence = 'Medium';
  } else {
    interpretationConfidence =
      options.kind === 'confirmed' || options.kind === 'risk' ? 'High' : 'Medium';
  }

  let classification: RequirementClassification | undefined;
  if (options.kind === 'confirmed') {
    classification = match === 'verbatim' ? 'Explicit' : 'Inferred';
  } else if (options.kind === 'ambiguous') {
    classification = 'Inferred';
  } else if (options.kind === 'missing') {
    classification = 'Missing';
  }

  return {
    evidenceQuote: trimmedQuote,
    evidenceVerified,
    evidenceStatus,
    interpretationConfidence,
    ...(classification ? { classification } : {}),
    ...(sourceDocument ? { sourceDocument } : {}),
  };
}

export function getNextReqCode(brief: AnalysisBrief, offset = 0): string {
  const allCodes = [
    ...brief.confirmedRequirements.map((r) => r.reqCode),
    ...brief.ambiguousRequirements.map((a) => a.reqCode),
    ...brief.missingRequirements.map((m) => m.reqCode),
  ].filter((c): c is string => Boolean(c));

  const used = new Set(allCodes);
  let maxNum = 0;
  for (const code of allCodes) {
    const m = /^REQ-(\d+)$/i.exec(code.trim());
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }

  let candidate = maxNum + 1 + offset;
  let formatted = `REQ-${String(candidate).padStart(3, '0')}`;
  while (used.has(formatted)) {
    candidate += 1;
    formatted = `REQ-${String(candidate).padStart(3, '0')}`;
  }
  return formatted;
}

export function migrateRequirementReferences(
  brief: AnalysisBrief,
  idMap: Map<string, string>
): AnalysisBrief {
  if (idMap.size === 0) return brief;
  const remapId = (id: string) => idMap.get(id) ?? id;
  const remapList = (ids?: string[]) =>
    ids ? Array.from(new Set(ids.map(remapId))) : undefined;

  return {
    ...brief,
    conflicts: (brief.conflicts || []).map((c) => ({
      ...c,
      relatedRequirementIds: Array.from(
        new Set((c.relatedRequirementIds || []).map(remapId))
      ),
    })),
    dependencies: (brief.dependencies || []).map((d) => ({
      ...d,
      sourceId: remapId(d.sourceId),
      targetId: remapId(d.targetId),
    })),
    prioritisedQuestions: brief.prioritisedQuestions.map((q) => {
      const mapped = remapList(q.relatedRequirementIds);
      return mapped ? { ...q, relatedRequirementIds: mapped } : q;
    }),
    functionalDeliverables: brief.functionalDeliverables.map((del) => {
      const mapped = remapList(del.relatedRequirementIds);
      return mapped ? { ...del, relatedRequirementIds: mapped } : del;
    }),
    scopeRisks: brief.scopeRisks.map((risk) => {
      const mapped = remapList(risk.relatedRequirementIds);
      return mapped ? { ...risk, relatedRequirementIds: mapped } : risk;
    }),
    testCases: (brief.testCases || []).map((tc) => ({
      ...tc,
      relatedReqId: remapId(tc.relatedReqId),
    })),
  };
}

function isLegacySyntheticScopeChangeQuote(quote: string): boolean {
  const q = quote.trim();
  return (
    q.startsWith('Accepted scope change (') ||
    q.startsWith('Scope change proposal:') ||
    q.startsWith('Scope change proposal (')
  );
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
  const existingCodes = [
    ...brief.confirmedRequirements.map((r) => r.reqCode),
    ...brief.ambiguousRequirements.map((a) => a.reqCode),
    ...brief.missingRequirements.map((m) => m.reqCode),
  ].filter((c): c is string => Boolean(c));

  const usedCodes = new Set<string>(existingCodes);
  let maxExistingNum = 0;
  for (const code of existingCodes) {
    const match = /^REQ-(\d+)$/i.exec(code.trim());
    if (match) {
      const num = Number.parseInt(match[1], 10);
      if (Number.isFinite(num) && num > maxExistingNum) {
        maxExistingNum = num;
      }
    }
  }
  let reqCounter = maxExistingNum + 1;
  const nextCode = () => {
    let candidate = `REQ-${String(reqCounter++).padStart(3, '0')}`;
    while (usedCodes.has(candidate)) {
      candidate = `REQ-${String(reqCounter++).padStart(3, '0')}`;
    }
    usedCodes.add(candidate);
    return candidate;
  };

  // Auto-heal legacy `miss-unverified-<id>` broken links when <id> is missing
  const activeReqIds = new Set<string>([
    ...brief.confirmedRequirements.map((r) => r.id),
    ...brief.ambiguousRequirements.map((a) => a.id),
    ...brief.missingRequirements.map((m) => m.id),
  ]);
  const legacyMigrations = new Map<string, string>();
  for (const miss of brief.missingRequirements) {
    if (miss.id.startsWith('miss-unverified-')) {
      const origId = miss.id.slice('miss-unverified-'.length);
      if (origId && !activeReqIds.has(origId)) {
        legacyMigrations.set(origId, miss.id);
      }
    }
  }

  const confirmed = brief.confirmedRequirements.map((req) => {
    const code = req.reqCode || nextCode();
    let evidenceStatus = req.evidenceStatus;
    let evidenceVerified = req.evidenceVerified;

    if (isLegacySyntheticScopeChangeQuote(req.evidenceQuote)) {
      evidenceStatus = 'scope_change_derived';
      evidenceVerified = false;
    } else if (!evidenceStatus && rawInput) {
      const m = verifyQuoteMatch(req.evidenceQuote, rawInput);
      evidenceStatus = toEvidenceStatus(m);
      evidenceVerified = m !== 'none';
    } else if (!evidenceStatus) {
      evidenceStatus =
        req.evidenceVerified === false
          ? 'unverified_needs_review'
          : 'verified_verbatim';
    }

    if (evidenceStatus === 'scope_change_derived') {
      evidenceVerified = false;
    }

    const resolvedSourceDoc =
      req.sourceDocument ||
      (evidenceStatus !== 'scope_change_derived'
        ? findSourceDocumentForQuote(req.evidenceQuote, rawInput)
        : undefined);

    return {
      ...req,
      reqCode: code,
      evidenceVerified:
        evidenceStatus === 'scope_change_derived'
          ? false
          : evidenceVerified ?? evidenceStatus !== 'unverified_needs_review',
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
        evidenceStatus === 'unverified_needs_review'
          ? downgradeConfidenceOnUnverified(amb.interpretationConfidence)
          : amb.interpretationConfidence || 'Medium',
    };
  });

  const missing = brief.missingRequirements.map((miss) => {
    const resolvedSourceDoc =
      miss.sourceDocument ||
      (miss.evidenceQuote
        ? findSourceDocumentForQuote(miss.evidenceQuote, rawInput)
        : undefined);
    return {
      ...miss,
      reqCode: miss.reqCode || nextCode(),
      classification: miss.classification || ('Missing' as const),
      interpretationConfidence: miss.interpretationConfidence || ('Medium' as const),
      ...(miss.evidenceQuote && !miss.evidenceStatus
        ? {
            evidenceStatus:
              miss.evidenceVerified === false
                ? ('unverified_needs_review' as const)
                : rawInput
                  ? toEvidenceStatus(verifyQuoteMatch(miss.evidenceQuote, rawInput))
                  : ('unverified_needs_review' as const),
          }
        : {}),
      ...(resolvedSourceDoc ? { sourceDocument: resolvedSourceDoc } : {}),
    };
  });

  const scopeRisks = brief.scopeRisks.map((risk) => {
    let evidenceStatus = risk.evidenceStatus;
    let evidenceVerified = risk.evidenceVerified;
    if (isLegacySyntheticScopeChangeQuote(risk.evidenceQuote)) {
      evidenceStatus = 'scope_change_derived';
      evidenceVerified = false;
    }
    const resolvedSourceDoc =
      risk.sourceDocument ||
      (evidenceStatus !== 'scope_change_derived'
        ? findSourceDocumentForQuote(risk.evidenceQuote, rawInput)
        : undefined);
    return {
      ...risk,
      ...(evidenceStatus ? { evidenceStatus } : {}),
      ...(evidenceVerified !== undefined ? { evidenceVerified } : {}),
      ...(resolvedSourceDoc ? { sourceDocument: resolvedSourceDoc } : {}),
    };
  });

  const recoveredDocs = reconstructDocumentsFromRawInput(
    rawInput,
    brief.documents || []
  );

  const hydratedBase: AnalysisBrief = {
    ...brief,
    confirmedRequirements: confirmed,
    ambiguousRequirements: ambiguous,
    missingRequirements: missing,
    scopeRisks,
    conflicts: brief.conflicts || [],
    changeProposals: brief.changeProposals || [],
    dependencies: brief.dependencies || [],
    testCases: (brief.testCases || []).map((tc, idx) => ({
      ...tc,
      testCaseCode: tc.testCaseCode || `TEST-${String(idx + 1).padStart(3, '0')}`,
      aiGenerated: true as const,
      executionStatus: 'not_executed' as const,
    })),
    documents: recoveredDocs,
    suggestions:
      brief.suggestions && brief.suggestions.length > 0
        ? brief.suggestions
        : buildDefaultSuggestions(brief),
  };

  return migrateRequirementReferences(hydratedBase, legacyMigrations);
}

/**
 * Server-side evidence grounding pass:
 * - Verifies verbatim/paraphrase source quotes against rawInput.
 * - Flags unverified items for human review rather than claiming AI verification.
 * - Preserves stable requirement identifiers and metadata if demoted.
 */
export function groundBriefEvidence(
  brief: AnalysisBrief,
  rawInput: string
): AnalysisBrief {
  const groundedConfirmed: AnalysisBrief['confirmedRequirements'] = [];
  const promotedToMissing: AnalysisBrief['missingRequirements'] = [];
  const usedMissingIds = new Set(brief.missingRequirements.map((m) => m.id));
  const usedAmbiguousIds = new Set(brief.ambiguousRequirements.map((a) => a.id));
  const idMigrations = new Map<string, string>();

  for (const req of brief.confirmedRequirements) {
    if (
      req.evidenceStatus === 'scope_change_derived' ||
      isLegacySyntheticScopeChangeQuote(req.evidenceQuote)
    ) {
      groundedConfirmed.push({
        ...req,
        evidenceVerified: false,
        evidenceStatus: 'scope_change_derived',
        classification: req.classification || 'Explicit',
        interpretationConfidence: req.interpretationConfidence || 'Medium',
      });
      continue;
    }

    const directMatch = verifyQuoteMatch(req.evidenceQuote, rawInput);
    if (directMatch !== 'none') {
      const status = toEvidenceStatus(directMatch);
      const sourceDocument =
        req.sourceDocument || findSourceDocumentForQuote(req.evidenceQuote, rawInput);
      groundedConfirmed.push({
        ...req,
        evidenceVerified: true,
        evidenceStatus: status,
        ...(sourceDocument ? { sourceDocument } : {}),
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
      const sourceDocument =
        req.sourceDocument || findSourceDocumentForQuote(matchedExcerpt, rawInput);
      groundedConfirmed.push({
        ...req,
        evidenceQuote: matchedExcerpt,
        evidenceVerified: true,
        evidenceStatus: 'paraphrase_matched',
        ...(sourceDocument ? { sourceDocument } : {}),
        classification: req.classification || 'Inferred',
        interpretationConfidence:
          req.interpretationConfidence === 'High'
            ? 'Medium'
            : req.interpretationConfidence || 'Medium',
      });
    } else {
      // Never invent client-confirmed requirements without source support;
      // preserve stable ID (unless colliding) and original quote/metadata so references never break.
      const canKeepId =
        !usedMissingIds.has(req.id) && !usedAmbiguousIds.has(req.id);
      const demotedId = canKeepId ? req.id : `miss-unverified-${req.id}`;
      usedMissingIds.add(demotedId);
      if (demotedId !== req.id) {
        idMigrations.set(req.id, demotedId);
      }

      const sourceDocument =
        req.sourceDocument || findSourceDocumentForQuote(req.evidenceQuote, rawInput);

      promotedToMissing.push({
        id: demotedId,
        ...(req.reqCode ? { reqCode: req.reqCode } : {}),
        title: req.title,
        description: req.description,
        rationale:
          'Source quote could not be matched verbatim in the submitted client text; flagged as missing/unverified for human review.',
        impact: req.priority === 'Must-Have' ? 'High' : 'Medium',
        category: req.category,
        classification: 'Missing',
        interpretationConfidence: 'Low',
        evidenceQuote: req.evidenceQuote,
        evidenceVerified: false,
        evidenceStatus: 'unverified_needs_review',
        ...(sourceDocument ? { sourceDocument } : {}),
        demotedFromConfirmed: true,
        originalPriority: req.priority,
        status: 'pending',
      });
    }
  }

  const groundedAmbiguous = brief.ambiguousRequirements.map((amb) => {
    const directMatch = verifyQuoteMatch(amb.evidenceQuote, rawInput);
    if (directMatch !== 'none') {
      const sourceDocument =
        amb.sourceDocument || findSourceDocumentForQuote(amb.evidenceQuote, rawInput);
      return {
        ...amb,
        evidenceVerified: true,
        evidenceStatus: toEvidenceStatus(directMatch),
        ...(sourceDocument ? { sourceDocument } : {}),
        classification: amb.classification || ('Inferred' as const),
        interpretationConfidence: amb.interpretationConfidence || ('Medium' as const),
      };
    }
    const matched = findBestMatchingExcerpt(
      [amb.title, amb.evidenceQuote],
      rawInput
    );
    if (matched) {
      const sourceDocument =
        amb.sourceDocument || findSourceDocumentForQuote(matched, rawInput);
      return {
        ...amb,
        evidenceQuote: matched,
        evidenceVerified: true,
        evidenceStatus: 'paraphrase_matched' as const,
        ...(sourceDocument ? { sourceDocument } : {}),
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
    if (
      risk.evidenceStatus === 'scope_change_derived' ||
      isLegacySyntheticScopeChangeQuote(risk.evidenceQuote)
    ) {
      return {
        ...risk,
        evidenceVerified: false,
        evidenceStatus: 'scope_change_derived' as const,
      };
    }
    const directMatch = verifyQuoteMatch(risk.evidenceQuote, rawInput);
    if (directMatch !== 'none') {
      const sourceDocument =
        risk.sourceDocument || findSourceDocumentForQuote(risk.evidenceQuote, rawInput);
      return {
        ...risk,
        evidenceVerified: true,
        evidenceStatus: toEvidenceStatus(directMatch),
        ...(sourceDocument ? { sourceDocument } : {}),
      };
    }
    const matched = findBestMatchingExcerpt(
      [risk.title, risk.evidenceQuote],
      rawInput
    );
    if (matched) {
      const sourceDocument =
        risk.sourceDocument || findSourceDocumentForQuote(matched, rawInput);
      return {
        ...risk,
        evidenceQuote: matched,
        evidenceVerified: true,
        evidenceStatus: 'paraphrase_matched' as const,
        ...(sourceDocument ? { sourceDocument } : {}),
      };
    }
    return {
      ...risk,
      evidenceVerified: false,
      evidenceStatus: 'unverified_needs_review' as const,
    };
  });

  const groundedConflicts = groundConflictsEvidence(
    brief.conflicts || [],
    rawInput
  );

  const migrated = migrateRequirementReferences(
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
    idMigrations
  );

  return hydrateLegacyBriefMetadata(migrated, rawInput);
}
