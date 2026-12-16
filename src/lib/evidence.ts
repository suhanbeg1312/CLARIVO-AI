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

const NUMBER_WORD_MAP: Record<string, string> = {
  zero: '0',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
};

const STOPWORD_TOKENS = new Set([
  'a',
  'an',
  'the',
  'their',
  'his',
  'her',
  'its',
  'our',
  'your',
  'my',
  'this',
  'that',
  'these',
  'those',
  'they',
  'them',
  'we',
  'you',
  'it',
  'who',
  'which',
  'whom',
  'whose',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'am',
  'do',
  'does',
  'did',
  'have',
  'has',
  'had',
  'to',
  'of',
  'in',
  'for',
  'with',
  'by',
  'on',
  'at',
  'from',
  'as',
  'into',
  'through',
  'via',
  'using',
  'use',
  'either',
  'also',
  'so',
  'such',
  'there',
  'or',
  'and',
  'format',
]);

const POLARITY_TOKENS = new Set([
  'not',
  'no',
  'never',
  'none',
  'neither',
  'nor',
  'without',
  'cannot',
  'cant',
  'dont',
  'doesnt',
  'didnt',
  'wont',
  'wouldnt',
  'shouldnt',
  'couldnt',
  'mustnt',
  'isnt',
  'arent',
  'exclude',
  'excluding',
  'except',
  'unless',
  'prohibit',
  'prohibited',
  'forbid',
  'forbidden',
  'disallow',
  'disallowed',
]);

const RESTRICTION_TOKENS = new Set([
  'only',
  'solely',
  'exclusively',
  'strictly',
  'merely',
  'always',
  'never',
  'every',
  'mandatory',
  'must',
  'shall',
  'require',
  'required',
  'optional',
  'optionally',
]);

const QUANTIFIER_TEMPORAL_TOKENS = new Set([
  'hundred',
  'thousand',
  'million',
  'billion',
  'first',
  'second',
  'third',
  'once',
  'twice',
  'half',
  'double',
  'triple',
  'percent',
  'percentage',
  'sec',
  'ms',
  'millisecond',
  'min',
  'minute',
  'hr',
  'hour',
  'day',
  'week',
  'weekend',
  'weekday',
  'month',
  'year',
  'quarter',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'annually',
  'hourly',
  'nightly',
  'overnight',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'morning',
  'afternoon',
  'evening',
  'night',
  'holiday',
  'kb',
  'mb',
  'gb',
  'tb',
  'bps',
  'kbps',
  'mbps',
  'rps',
  'qps',
  'sla',
  'uptime',
  'under',
  'over',
  'above',
  'below',
  'less',
  'more',
  'fewer',
  'greater',
  'exceed',
  'exceeding',
  'minimum',
  'maximum',
  'least',
  'most',
  'within',
  'before',
  'after',
  'until',
  'during',
  'between',
  'limit',
  'limited',
  'cap',
  'capped',
  'threshold',
  'instant',
  'immediately',
  'unlimited',
  'simultaneous',
  'simultaneously',
  'concurrent',
  'concurrently',
  'both',
]);

const CANONICAL_TOKEN_MAP: Record<string, string> = {
  administrator: 'admin',
  administrators: 'admin',
  admins: 'admin',
  admin: 'admin',
  quickly: 'quick',
  quick: 'quick',
  fast: 'quick',
  rapid: 'quick',
  rapidly: 'quick',
  registers: 'register',
  registered: 'register',
  registering: 'register',
  registration: 'register',
  signup: 'register',
  supports: 'support',
  supported: 'support',
  supporting: 'support',
  allows: 'allow',
  allowed: 'allow',
  allowing: 'allow',
  enables: 'enable',
  enabled: 'enable',
  enabling: 'enable',
  requires: 'require',
  required: 'require',
  requiring: 'require',
  retains: 'retain',
  retained: 'retain',
  retaining: 'retain',
  retention: 'retain',
  stores: 'store',
  stored: 'store',
  storing: 'store',
  loads: 'load',
  loaded: 'load',
  loading: 'load',
  exports: 'export',
  exported: 'export',
  exporting: 'export',
  imports: 'import',
  imported: 'import',
  importing: 'import',
  uploads: 'upload',
  uploaded: 'upload',
  uploading: 'upload',
  downloads: 'download',
  downloaded: 'download',
  downloading: 'download',
  encrypts: 'encrypt',
  encrypted: 'encrypt',
  encrypting: 'encrypt',
  verifies: 'verify',
  verified: 'verify',
  verifying: 'verify',
  notifies: 'notify',
  notified: 'notify',
  notifying: 'notify',
  integrates: 'integrate',
  integrated: 'integrate',
  integrating: 'integrate',
  authenticates: 'authenticate',
  authenticated: 'authenticate',
  authenticating: 'authenticate',
  authentication: 'authenticate',
  logs: 'log',
  logged: 'log',
  logging: 'log',
  seconds: 'second',
  milliseconds: 'millisecond',
  minutes: 'minute',
  hours: 'hour',
  days: 'day',
  weeks: 'week',
  weekends: 'weekend',
  weekdays: 'weekday',
  months: 'month',
  years: 'year',
  quarters: 'quarter',
  holidays: 'holiday',
  patients: 'patient',
  users: 'user',
  doctors: 'doctor',
  clinicians: 'clinician',
  clients: 'client',
  customers: 'customer',
  reports: 'report',
  files: 'file',
  records: 'record',
  alerts: 'alert',
  notifications: 'notification',
  webhooks: 'webhook',
  payments: 'payment',
  invoices: 'invoice',
  roles: 'role',
  permissions: 'permission',
  emails: 'email',
  numbers: 'number',
};

function normalizePhrasesForSemantics(text: string): string {
  return normalizeForMatch(text)
    .replace(/['’]t\b/g, 't')
    .replace(/\b(e-?mail address|e-?mail)\b/g, 'email')
    .replace(/\btelephone number\b/g, 'phone number')
    .replace(/\bcellphone number\b/g, 'phone number')
    .replace(/\bsign(?:s|ed|ing)? up\b/g, 'register')
    .replace(/\bcreat(?:e|es|ed|ing) (?:an )?account\b/g, 'register')
    .replace(/\b(?:sign(?:s|ed|ing)? in|log(?:s|ged|ging)? in)\b/g, 'login')
    .replace(/\b(?:sign(?:s|ed|ing)? out|log(?:s|ged|ging)? out)\b/g, 'logout')
    .replace(/\b(?:should|might|will|would|are|is|be) be able to\b/g, 'can')
    .replace(/\b(?:should|might|will|would|are|is)?\s*\bable to\b/g, 'can')
    .replace(/\bsingle sign-?on\b/g, 'sso')
    .replace(/\btwo-?factor\b/g, '2fa')
    .replace(/\bmulti-?factor\b/g, 'mfa')
    .replace(/\breal-?time\b/g, 'realtime')
    .replace(/\bend-?to-?end\b/g, 'e2e')
    .replace(/\bwrite-once\b/g, 'write once')
    .replace(/\bper week\b/g, 'weekly')
    .replace(/\bper day\b/g, 'daily')
    .replace(/\bper month\b/g, 'monthly')
    .replace(/\bper year\b/g, 'yearly');
}

function canonicalizeToken(token: string): string {
  if (token in NUMBER_WORD_MAP) return NUMBER_WORD_MAP[token];
  if (token in CANONICAL_TOKEN_MAP) return CANONICAL_TOKEN_MAP[token];
  if (
    token.length >= 5 &&
    token.endsWith('s') &&
    !token.endsWith('ss') &&
    !token.endsWith('us') &&
    !token.endsWith('is') &&
    !token.endsWith('ics') &&
    !token.endsWith('ness') &&
    !token.endsWith('less') &&
    token !== 'this' &&
    token !== 'does' &&
    token !== 'uses'
  ) {
    return token.slice(0, -1);
  }
  return token;
}

function tokenizeSemantics(text: string): string[] {
  const normalized = normalizePhrasesForSemantics(text)
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();
  if (!normalized) return [];
  return normalized
    .split(/\s+/)
    .filter(Boolean)
    .map(canonicalizeToken);
}

function extractGuardTokens(tokens: string[]): {
  polarity: Set<string>;
  restrictions: Set<string>;
  quantifiers: Set<string>;
  content: Set<string>;
} {
  const polarity = new Set<string>();
  const restrictions = new Set<string>();
  const quantifiers = new Set<string>();
  const content = new Set<string>();

  for (const tok of tokens) {
    if (POLARITY_TOKENS.has(tok)) polarity.add(tok);
    if (RESTRICTION_TOKENS.has(tok)) restrictions.add(tok);
    if (/\d/.test(tok) || QUANTIFIER_TEMPORAL_TOKENS.has(tok)) {
      quantifiers.add(tok);
    }
    if (!STOPWORD_TOKENS.has(tok) && (tok.length >= 2 || /\d/.test(tok))) {
      content.add(tok);
    }
  }

  return { polarity, restrictions, quantifiers, content };
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) {
    if (!b.has(item)) return false;
  }
  return true;
}

function hasAnyUngroundedToken(
  quoteTokens: Set<string>,
  sourceTokens: Set<string>
): boolean {
  for (const tok of quoteTokens) {
    if (!sourceTokens.has(tok)) return true;
  }
  return false;
}

function extractOrAlternatives(tokens: string[]): Array<[string[], string[]]> {
  const groups: Array<[string[], string[]]> = [];
  for (let i = 1; i < tokens.length - 1; i++) {
    if (tokens[i] !== 'or') continue;
    const left: string[] = [];
    for (let j = i - 1; j >= 0 && left.length < 2; j--) {
      if (!STOPWORD_TOKENS.has(tokens[j]) && tokens[j].length >= 2) {
        left.push(tokens[j]);
      } else if (left.length > 0) {
        break;
      }
    }
    const right: string[] = [];
    for (let j = i + 1; j < tokens.length && right.length < 2; j++) {
      if (!STOPWORD_TOKENS.has(tokens[j]) && tokens[j].length >= 2) {
        right.push(tokens[j]);
      } else if (right.length > 0) {
        break;
      }
    }
    if (left.length > 0 && right.length > 0) {
      groups.push([left, right]);
    }
  }
  return groups;
}

function isStrictParaphraseMatch(quote: string, sourceSentence: string): boolean {
  const quoteTokens = tokenizeSemantics(quote);
  const sourceTokens = tokenizeSemantics(sourceSentence);
  if (quoteTokens.length < 3 || sourceTokens.length < 3) return false;

  const q = extractGuardTokens(quoteTokens);
  const s = extractGuardTokens(sourceTokens);

  if (q.content.size < 3 || s.content.size < 3) return false;

  // 1. Strict polarity symmetry (adding or removing negation invalidates paraphrase)
  if (!setsEqual(q.polarity, s.polarity)) return false;

  // 2. Strict restriction/obligation/exclusivity symmetry
  if (!setsEqual(q.restrictions, s.restrictions)) return false;

  // 3. No ungrounded numbers, units, timeframes, or comparative limits in quote
  if (hasAnyUngroundedToken(q.quantifiers, s.quantifiers)) return false;

  // 4. Disjunction ("or") integrity: do not turn "A or B" into "A and B" or drop an alternative
  const sourceOrGroups = extractOrAlternatives(sourceTokens);
  if (sourceOrGroups.length > 0) {
    const sourceHasAnd = sourceTokens.includes('and');
    const quoteHasAnd = quoteTokens.includes('and');
    if (quoteHasAnd && !sourceHasAnd) return false;

    for (const [left, right] of sourceOrGroups) {
      const hasLeft = left.some((t) => q.content.has(t));
      const hasRight = right.some((t) => q.content.has(t));
      if (hasLeft !== hasRight) return false;
    }
  }

  // 5. 100% of substantive content tokens in the quote must be grounded in the source
  for (const tok of q.content) {
    if (!s.content.has(tok)) {
      return false;
    }
  }

  // 6. High bidirectional source content coverage (>= 85%) so omitted clauses/constraints fail
  let coveredSource = 0;
  for (const tok of s.content) {
    if (q.content.has(tok)) coveredSource += 1;
  }
  const sourceCoverage = coveredSource / s.content.size;
  return sourceCoverage >= 0.85;
}

function hasUnsupportedClaimTokens(quote: string, sourceSentence: string): boolean {
  const quoteTokens = tokenizeSemantics(quote);
  const sourceTokens = tokenizeSemantics(sourceSentence);
  if (quoteTokens.length === 0) return false;

  const q = extractGuardTokens(quoteTokens);
  const s = extractGuardTokens(sourceTokens);

  if (hasAnyUngroundedToken(q.polarity, s.polarity)) return true;
  if (hasAnyUngroundedToken(q.restrictions, s.restrictions)) return true;
  if (hasAnyUngroundedToken(q.quantifiers, s.quantifiers)) return true;

  // If the AI's quote already mirrors >= 3 content words of the source sentence
  // yet adds ungrounded substantive tokens (e.g. "... on weekends"), reject rescue.
  let shared = 0;
  for (const tok of q.content) {
    if (s.content.has(tok)) shared += 1;
  }
  if (shared >= 3 && hasAnyUngroundedToken(q.content, s.content)) {
    return true;
  }
  return false;
}

interface CandidateSpan {
  start: number;
  end: number;
  text: string;
}

function extractSourceCandidateSpans(rawInput: string): CandidateSpan[] {
  const spans: CandidateSpan[] = [];
  const sentenceRegex = /(?:[^\n.!?;]|(?<=\d)[.;](?=\d))+/g;
  let match: RegExpExecArray | null;

  while ((match = sentenceRegex.exec(rawInput)) !== null) {
    const rawSeg = match[0];
    const leadingTrim = rawSeg.length - rawSeg.trimStart().length;
    const trimmedSeg = rawSeg.trim();
    if (trimmedSeg.length < 12) continue;
    if (/^===\s*SOURCE DOCUMENT:/i.test(trimmedSeg)) continue;

    const segStart = match.index + leadingTrim;
    spans.push({
      start: segStart,
      end: segStart + trimmedSeg.length,
      text: trimmedSeg,
    });

    // Also include comma-conjunction subclauses for compound sentences
    const clauseSplitRegex = /,\s+(?:and|but|while|whereas)\s+/gi;
    let lastLocalEnd = 0;
    let clauseMatch: RegExpExecArray | null;
    while ((clauseMatch = clauseSplitRegex.exec(trimmedSeg)) !== null) {
      const subText = trimmedSeg.slice(lastLocalEnd, clauseMatch.index).trim();
      if (subText.length >= 12) {
        const subLead = trimmedSeg
          .slice(lastLocalEnd, clauseMatch.index)
          .search(/\S|$/);
        spans.push({
          start: segStart + lastLocalEnd + subLead,
          end: segStart + lastLocalEnd + subLead + subText.length,
          text: subText,
        });
      }
      lastLocalEnd = clauseMatch.index + clauseMatch[0].length;
    }
    if (lastLocalEnd > 0 && lastLocalEnd < trimmedSeg.length) {
      const tailRaw = trimmedSeg.slice(lastLocalEnd);
      const tailTrimmed = tailRaw.trim();
      if (tailTrimmed.length >= 12) {
        const tailLead = tailRaw.length - tailRaw.trimStart().length;
        spans.push({
          start: segStart + lastLocalEnd + tailLead,
          end: segStart + lastLocalEnd + tailLead + tailTrimmed.length,
          text: tailTrimmed,
        });
      }
    }
  }

  return spans;
}

export function verifyQuoteMatch(
  quote: string,
  rawInput: string
): 'verbatim' | 'paraphrase' | 'none' {
  const normQuote = normalizeForMatch(quote);
  if (normQuote.length < 6) return 'none';
  const normSource = normalizeForMatch(rawInput);
  if (normSource.includes(normQuote)) return 'verbatim';

  const normQuoteNoTrailingPunct = normQuote.replace(/[.!?]+$/, '').trim();
  if (
    normQuoteNoTrailingPunct.length >= 6 &&
    normSource.includes(normQuoteNoTrailingPunct)
  ) {
    return 'verbatim';
  }

  const spans = extractSourceCandidateSpans(rawInput);
  for (const span of spans) {
    if (isStrictParaphraseMatch(quote, span.text)) {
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
 * and strictly verified paraphrase-matched sentences. Never highlights unverified claims.
 */
export function findHighlightSpanInSource(
  rawInput: string,
  quote: string | null | undefined
): SourceHighlightSpan | null {
  const trimmed = quote?.trim() ?? '';
  if (!rawInput || trimmed.length < 4) return null;

  // 1. Exact case-insensitive substring (or without trailing sentence punctuation)
  const candidates = [trimmed, trimmed.replace(/[.!?]+$/, '').trim()].filter(
    (c, idx, arr) => c.length >= 4 && arr.indexOf(c) === idx
  );

  for (const candidate of candidates) {
    const directIdx = rawInput.toLowerCase().indexOf(candidate.toLowerCase());
    if (directIdx >= 0) {
      return {
        start: directIdx,
        end: directIdx + candidate.length,
        matchType: 'verbatim',
        matchedText: rawInput.slice(directIdx, directIdx + candidate.length),
      };
    }

    // 2. Whitespace & smart-quote flexible verbatim regex
    const rawTokens = candidate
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
        // Fall through to strict paraphrase span search
      }
    }
  }

  // 3. Strictly verified paraphrase span only (matches verifyQuoteMatch semantics)
  const spans = extractSourceCandidateSpans(rawInput);
  let bestSpan: (CandidateSpan & { score: number }) | null = null;

  for (const span of spans) {
    if (!isStrictParaphraseMatch(trimmed, span.text)) continue;
    const score = 1 - Math.min(0.2, span.text.length / 4000);
    if (!bestSpan || score > bestSpan.score) {
      bestSpan = { ...span, score };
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
  rawInput: string,
  evidenceQuoteToProtect?: string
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

  if (bestScore < 0.35 || !bestSegment) return null;
  if (
    evidenceQuoteToProtect &&
    hasUnsupportedClaimTokens(evidenceQuoteToProtect, bestSegment)
  ) {
    return null;
  }

  return bestSegment;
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
        rawInput,
        conflict.quoteA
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
        rawInput,
        conflict.quoteB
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
      rawInput,
      req.evidenceQuote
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
      rawInput,
      amb.evidenceQuote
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
      rawInput,
      risk.evidenceQuote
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
