import type {
  AnalysisBrief,
  BriefAssumption,
  BriefConflict,
  BriefConstraint,
  ConfidenceTier,
  EvidenceVerificationStatus,
  NfrCategory,
  ProjectSuggestion,
  RequirementClassification,
  RequirementType,
  ScopeRiskItem,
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
    if (
      verifyQuoteMatch(quote, chunk) !== 'none' ||
      hasGroundedPartialPhraseMatch(quote, chunk)
    ) {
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

function normalizeQuotesPreservingLength(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');
}

interface WordBoundedOccurrence {
  start: number;
  end: number;
  matchedText: string;
  isCompleteSpan: boolean;
}

function isCompleteSentenceOrClauseSpan(
  source1to1: string,
  start: number,
  end: number
): boolean {
  const matchedText = source1to1.slice(start, end);
  const before = source1to1.slice(0, start);
  const after = source1to1.slice(end);

  const leftBoundaryOk =
    before.trim().length === 0 ||
    /(?:^|[\n.!?;:]|===\s*SOURCE DOCUMENT:[^\n]+===)\s*["'(]*$/i.test(before) ||
    /(?:^|\n)\s*(?:[-*•]|\d+[.)])\s+["'(]*$/.test(before) ||
    /,\s+(?:and|but|while|whereas)\s+["'(]*$/i.test(before);

  if (!leftBoundaryOk) return false;

  const matchedEndsWithTerminal = /[.!?;]\s*$/.test(matchedText);
  if (matchedEndsWithTerminal) {
    return !/^\d/.test(after) && /^["')]*(?:$|\s)/.test(after);
  }

  return (
    /^["')]*(?:$|\s*(?:\n|===\s*SOURCE DOCUMENT:))/i.test(after) ||
    /^["')]*(?:[.!?]+(?!\d)|;)/.test(after) ||
    /^["')]*,\s+(?:and|but|while|whereas)\b/i.test(after)
  );
}

function findWordBoundedOccurrences(
  quote: string,
  rawInput: string,
  minLength = 6
): WordBoundedOccurrence[] {
  const trimmed = quote.trim();
  const normQuote = normalizeForMatch(trimmed);
  if (!rawInput || normQuote.length < minLength) return [];

  const source1to1 = normalizeQuotesPreservingLength(rawInput);
  const quote1to1 = normalizeQuotesPreservingLength(trimmed);
  const candidates = [quote1to1, quote1to1.replace(/[.!?]+$/, '').trim()].filter(
    (c, idx, arr) =>
      normalizeForMatch(c).length >= minLength && arr.indexOf(c) === idx
  );

  const occurrences: WordBoundedOccurrence[] = [];
  const seenRanges = new Set<string>();

  for (const candidate of candidates) {
    const tokens = candidate
      .split(/\s+/)
      .filter(Boolean)
      .map((tok) => tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (tokens.length === 0) continue;

    let regex: RegExp;
    try {
      regex = new RegExp(tokens.join('\\s+'), 'gi');
    } catch {
      continue;
    }

    let match: RegExpExecArray | null;
    while ((match = regex.exec(source1to1)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      const matchedText = rawInput.slice(start, end);
      const firstChar = matchedText[0] ?? '';
      const lastChar = matchedText[matchedText.length - 1] ?? '';

      const startBoundaryOk =
        !/[A-Za-z0-9]/.test(firstChar) ||
        start === 0 ||
        !/[A-Za-z0-9]/.test(source1to1[start - 1]);
      const endBoundaryOk =
        !/[A-Za-z0-9]/.test(lastChar) ||
        end === source1to1.length ||
        !/[A-Za-z0-9]/.test(source1to1[end]);

      if (!startBoundaryOk || !endBoundaryOk) {
        if (match[0].length === 0) regex.lastIndex += 1;
        continue;
      }

      const key = `${start}:${end}`;
      if (!seenRanges.has(key)) {
        seenRanges.add(key);
        occurrences.push({
          start,
          end,
          matchedText,
          isCompleteSpan: isCompleteSentenceOrClauseSpan(source1to1, start, end),
        });
      }
    }
  }

  return occurrences;
}

function hasGroundedPartialPhraseMatch(quote: string, rawInput: string): boolean {
  const occurrences = findWordBoundedOccurrences(quote, rawInput, 6);
  if (occurrences.length === 0) return false;
  const wordTokens = normalizeForMatch(quote).split(/\s+/).filter(Boolean);
  return wordTokens.length >= 2;
}

function isTruncatedFragmentAgainstSourceSegment(
  quote: string,
  segment: string
): boolean {
  const occurrences = findWordBoundedOccurrences(quote, segment, 6);
  if (occurrences.length === 0) return false;

  for (const occ of occurrences) {
    if (occ.isCompleteSpan) return false;
    const before = segment.slice(0, occ.start).trim();
    const after = segment.slice(occ.end).trim();
    if (after.length > 0 && !/^[.!?;]+$/.test(after)) {
      return true;
    }
    if (
      before.length > 0 &&
      /\b(?:not|never|no|without|unless|except|only|if|when|while|although)\b/i.test(
        before
      )
    ) {
      return true;
    }
  }
  return false;
}

export function verifyQuoteMatch(
  quote: string,
  rawInput: string
): 'verbatim' | 'paraphrase' | 'none' {
  const normQuote = normalizeForMatch(quote);
  if (normQuote.length < 6) return 'none';

  const occurrences = findWordBoundedOccurrences(quote, rawInput, 6);
  if (occurrences.some((occ) => occ.isCompleteSpan)) {
    return 'verbatim';
  }

  // If the quote already appears verbatim inside rawInput only as an incomplete/truncated
  // fragment (not a complete sentence or independent clause), never promote it via paraphrase matching.
  if (occurrences.length > 0) {
    return 'none';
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
 * Enforces word boundaries and distinguishes complete sentence/clause verbatim
 * matches from grounded partial phrases and strictly verified paraphrases.
 */
export function findHighlightSpanInSource(
  rawInput: string,
  quote: string | null | undefined
): SourceHighlightSpan | null {
  const trimmed = quote?.trim() ?? '';
  if (!rawInput || trimmed.length < 4) return null;

  // 1. Word-bounded substring match: complete sentence/clause => 'verbatim';
  // grounded partial phrase / incomplete fragment => 'paraphrase' (never 'verbatim').
  const occurrences = findWordBoundedOccurrences(trimmed, rawInput, 4);
  if (occurrences.length > 0) {
    const completeMatch = occurrences.find((occ) => occ.isCompleteSpan);
    if (completeMatch) {
      return {
        start: completeMatch.start,
        end: completeMatch.end,
        matchType: 'verbatim',
        matchedText: completeMatch.matchedText,
      };
    }

    const partialMatch = occurrences[0];
    return {
      start: partialMatch.start,
      end: partialMatch.end,
      matchType: 'paraphrase',
      matchedText: partialMatch.matchedText,
    };
  }

  // 2. Strictly verified paraphrase span only (matches verifyQuoteMatch semantics)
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
    (hasUnsupportedClaimTokens(evidenceQuoteToProtect, bestSegment) ||
      isTruncatedFragmentAgainstSourceSegment(evidenceQuoteToProtect, bestSegment))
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
  if (!trimmedQuote) {
    const classification: RequirementClassification | undefined =
      options.kind === 'confirmed'
        ? 'Inferred'
        : options.kind === 'ambiguous'
          ? 'Inferred'
          : options.kind === 'missing'
            ? 'Missing'
            : undefined;
    return {
      evidenceQuote: '',
      evidenceVerified: false,
      evidenceStatus: 'unverified_needs_review',
      interpretationConfidence: options.kind === 'missing' ? 'Medium' : 'Low',
      ...(classification ? { classification } : {}),
      sourceDocument: undefined,
    };
  }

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

export function normalizeOptionalCriteriaList(
  criteria?: string[]
): string[] | undefined {
  if (!Array.isArray(criteria)) return undefined;
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of criteria) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().replace(/^[-*•]\s+/, '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed);
    if (cleaned.length >= 6) break;
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

const VALID_NFR_CATEGORIES = new Set<NfrCategory>([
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
]);

const COMPATIBILITY_NFR_PATTERN =
  /\b(compatib(?:ility|le)|cross-?browser|browser support|web browsers?|chrome|safari|firefox|edge|mobile browsers?|ios safari|android chrome|device support|operating systems?|os support)\b/;

const ACCESSIBILITY_NFR_PATTERN =
  /\b(wcag|accessibility|accessible|screen ?reader|aria|keyboard navigation|a11y|assistive|color contrast|alt text|captioning)\b/;

export function inferNfrCategory(input: {
  nfrCategory?: NfrCategory;
  category?: string;
  title?: string;
  description?: string;
}): NfrCategory {
  const combined = `${input.category || ''} ${input.title || ''} ${input.description || ''}`.toLowerCase();

  // Never classify browser/device/OS compatibility under Accessibility unless explicit accessibility cues exist.
  if (
    input.nfrCategory === 'Accessibility' &&
    COMPATIBILITY_NFR_PATTERN.test(combined) &&
    !ACCESSIBILITY_NFR_PATTERN.test(combined)
  ) {
    return 'Compatibility';
  }

  if (
    input.nfrCategory &&
    VALID_NFR_CATEGORIES.has(input.nfrCategory) &&
    input.nfrCategory !== 'General'
  ) {
    return input.nfrCategory;
  }
  if (
    /\b(gdpr|hipaa|soc ?2|pci-?dss|iso ?27001|ferpa|ccpa|compliance|regulatory|data residency|retention policy|retain(?:ed)? for \d+\s+year)\b/.test(
      combined
    )
  ) {
    return 'Compliance';
  }
  if (
    /\b(encrypt|encryption|aes|tls|ssl|rbac|role-?based access|audit log|owasp|xss|csrf|mfa|2fa|multi-?factor|sso|single sign-?on|rate limit|penetration|zero-?trust|vulnerability|security)\b/.test(
      combined
    )
  ) {
    return 'Security';
  }
  if (
    /\b(latency|response time|load time|throughput|rps|qps|p95|p99|under \d+\s*(?:ms|millisecond|second)s?|sub-?second|caching|page load|sla)\b/.test(
      combined
    )
  ) {
    return 'Performance';
  }
  if (
    /\b(scalab|concurrent user|horizontal scal|auto-?scal|load balanc|high volume|sharding)\b/.test(
      combined
    )
  ) {
    return 'Scalability';
  }
  if (
    /\b(uptime|availability|99\.\d+%|failover|disaster recovery|rpo|rto|high availability|redundanc|multi-?region)\b/.test(
      combined
    )
  ) {
    return 'Availability';
  }
  if (COMPATIBILITY_NFR_PATTERN.test(combined)) {
    return 'Compatibility';
  }
  if (ACCESSIBILITY_NFR_PATTERN.test(combined)) {
    return 'Accessibility';
  }
  if (
    /\b(observability|telemetry|metrics|distributed tracing|alerting|health check|datadog|sentry|monitoring)\b/.test(
      combined
    )
  ) {
    return 'Observability';
  }
  if (
    /\b(data retention|archival|backup|immutable storage|write-once|encryption at rest|data migration)\b/.test(
      combined
    )
  ) {
    return 'Data';
  }
  return 'General';
}

export function inferRequirementType(input: {
  requirementType?: RequirementType;
  nfrCategory?: NfrCategory;
  category?: string;
  title?: string;
  description?: string;
}): RequirementType {
  if (
    input.requirementType === 'Functional' ||
    input.requirementType === 'Non-Functional' ||
    input.requirementType === 'Constraint'
  ) {
    return input.requirementType;
  }
  if (input.nfrCategory) {
    return 'Non-Functional';
  }

  const category = (input.category || '').toLowerCase();
  const combined = `${category} ${input.title || ''} ${input.description || ''}`.toLowerCase();

  if (
    /\b(constraint|budget|timeline|deadline|contract|vendor|hosting|platform)\b/.test(
      category
    ) ||
    /\b(budget cap|fixed budget|fixed deadline|hard deadline|launch by|go-live date|must (?:run|deploy|host|be hosted) (?:on|in|within)|vendor lock|hosted exclusively on)\b/.test(
      combined
    )
  ) {
    return 'Constraint';
  }

  if (
    /\b(non-?functional|nfr|security|performance|scalability|availability|compliance|compatibility|accessibility|observability|reliability|sla|privacy|infrastructure|devops)\b/.test(
      category
    ) ||
    /\b(encrypt|encryption|aes-?\d+|tls|ssl|rbac|role-?based access|audit log|owasp|xss|csrf|gdpr|hipaa|soc ?2|pci-?dss|iso ?27001|wcag|compatib(?:ility|le)|cross-?browser|browser support|mobile browsers?|uptime|99\.\d+%|failover|disaster recovery|latency|response time|load time|under \d+\s*(?:ms|millisecond|second)s?|p95|p99|concurrent user|auto-?scal|immutable storage|write-once|retain(?:ed)? for \d+\s+year|observability|distributed tracing)\b/.test(
      combined
    )
  ) {
    return 'Non-Functional';
  }

  return 'Functional';
}

export interface ResolvedRequirementInfo {
  id: string;
  reqCode: string;
  title: string;
  kind: 'confirmed' | 'ambiguous' | 'missing';
  label: string;
}

export function resolveRequirementInfo(
  brief: Pick<
    AnalysisBrief,
    'confirmedRequirements' | 'ambiguousRequirements' | 'missingRequirements'
  >,
  requirementIdOrCode: string
): ResolvedRequirementInfo | null {
  const query = requirementIdOrCode?.trim();
  if (!query) return null;
  const lowerQuery = query.toLowerCase();

  const entries: Array<{
    id: string;
    reqCode: string;
    title: string;
    kind: 'confirmed' | 'ambiguous' | 'missing';
  }> = [];

  brief.confirmedRequirements.forEach((r, idx) => {
    entries.push({
      id: r.id,
      reqCode: r.reqCode || `REQ-${String(idx + 1).padStart(3, '0')}`,
      title: r.title,
      kind: 'confirmed',
    });
  });

  const ambOffset = brief.confirmedRequirements.length;
  brief.ambiguousRequirements.forEach((a, idx) => {
    entries.push({
      id: a.id,
      reqCode: a.reqCode || `REQ-${String(ambOffset + idx + 1).padStart(3, '0')}`,
      title: a.title,
      kind: 'ambiguous',
    });
  });

  const missOffset = ambOffset + brief.ambiguousRequirements.length;
  brief.missingRequirements.forEach((m, idx) => {
    entries.push({
      id: m.id,
      reqCode: m.reqCode || `REQ-${String(missOffset + idx + 1).padStart(3, '0')}`,
      title: m.title,
      kind: 'missing',
    });
  });

  const match =
    entries.find((e) => e.id === query) ||
    entries.find((e) => e.reqCode.toLowerCase() === lowerQuery) ||
    entries.find((e) => e.id === `miss-unverified-${query}`) ||
    (query.startsWith('miss-unverified-')
      ? entries.find((e) => e.id === query.slice('miss-unverified-'.length))
      : undefined);

  if (!match) return null;
  return {
    ...match,
    label: `${match.reqCode} · ${match.title}`,
  };
}

export function resolveRequirementLabel(
  brief: Pick<
    AnalysisBrief,
    'confirmedRequirements' | 'ambiguousRequirements' | 'missingRequirements'
  >,
  requirementIdOrCode: string,
  options: { includeTitle?: boolean; separator?: string } = {}
): string {
  const { includeTitle = true, separator = ' · ' } = options;
  const info = resolveRequirementInfo(brief, requirementIdOrCode);
  if (!info) return requirementIdOrCode;
  return includeTitle ? `${info.reqCode}${separator}${info.title}` : info.reqCode;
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
    assumptions: (brief.assumptions || []).map((assumption) => {
      const mapped = remapList(assumption.relatedRequirementIds);
      return mapped
        ? { ...assumption, relatedRequirementIds: mapped }
        : assumption;
    }),
  };
}

/**
 * Validates and prunes broken or non-existent requirement references across
 * questions, deliverables, risks, conflicts, assumptions, dependencies, and test cases.
 * Resolves REQ-NNN codes to internal IDs when possible and removes dangling IDs.
 */
export function sanitizeBriefRelationships(brief: AnalysisBrief): AnalysisBrief {
  const validReqIds = new Set<string>();
  const codeToId = new Map<string, string>();
  const idToCode = new Map<string, string>();

  const registerReq = (id: string, reqCode?: string) => {
    validReqIds.add(id);
    if (reqCode) {
      codeToId.set(reqCode.toLowerCase(), id);
      idToCode.set(id, reqCode);
    }
  };

  brief.confirmedRequirements.forEach((r, idx) =>
    registerReq(r.id, r.reqCode || `REQ-${String(idx + 1).padStart(3, '0')}`)
  );
  const ambOffset = brief.confirmedRequirements.length;
  brief.ambiguousRequirements.forEach((a, idx) =>
    registerReq(
      a.id,
      a.reqCode || `REQ-${String(ambOffset + idx + 1).padStart(3, '0')}`
    )
  );
  const missOffset = ambOffset + brief.ambiguousRequirements.length;
  brief.missingRequirements.forEach((m, idx) =>
    registerReq(
      m.id,
      m.reqCode || `REQ-${String(missOffset + idx + 1).padStart(3, '0')}`
    )
  );

  const resolveValidId = (rawId: string): string | null => {
    const trimmed = typeof rawId === 'string' ? rawId.trim() : '';
    if (!trimmed) return null;
    if (validReqIds.has(trimmed)) return trimmed;
    const byCode = codeToId.get(trimmed.toLowerCase());
    if (byCode && validReqIds.has(byCode)) return byCode;
    return null;
  };

  const pruneIds = (ids?: string[]): string[] | undefined => {
    if (!Array.isArray(ids)) return undefined;
    const seen = new Set<string>();
    const out: string[] = [];
    for (const id of ids) {
      const resolved = resolveValidId(id);
      if (resolved && !seen.has(resolved)) {
        seen.add(resolved);
        out.push(resolved);
      }
    }
    return out;
  };

  const isComponentTargetId = (id: string) => /^comp-[a-z0-9-]+$/i.test(id.trim());

  const sanitizedDependencies = (brief.dependencies || []).flatMap((dep) => {
    const src = resolveValidId(dep.sourceId);
    if (!src) return [];
    const trimmedTarget = dep.targetId?.trim() || '';
    const resolvedTarget = resolveValidId(trimmedTarget);
    const target =
      resolvedTarget || (isComponentTargetId(trimmedTarget) ? trimmedTarget : null);
    if (!target || src === target) return [];
    return [
      {
        ...dep,
        sourceId: src,
        targetId: target,
      },
    ];
  });

  const sanitizedTestCases = (brief.testCases || []).flatMap((tc) => {
    const resolved =
      resolveValidId(tc.relatedReqId) ||
      (tc.relatedReqCode ? resolveValidId(tc.relatedReqCode) : null);
    if (!resolved) return [];
    const reqCode = idToCode.get(resolved) || tc.relatedReqCode;
    return [
      {
        ...tc,
        relatedReqId: resolved,
        ...(reqCode ? { relatedReqCode: reqCode } : {}),
      },
    ];
  });

  return {
    ...brief,
    prioritisedQuestions: brief.prioritisedQuestions.map((q) => {
      const pruned = pruneIds(q.relatedRequirementIds);
      return pruned !== undefined ? { ...q, relatedRequirementIds: pruned } : q;
    }),
    functionalDeliverables: brief.functionalDeliverables.map((del) => {
      const pruned = pruneIds(del.relatedRequirementIds);
      return pruned !== undefined ? { ...del, relatedRequirementIds: pruned } : del;
    }),
    scopeRisks: brief.scopeRisks.map((risk) => {
      const pruned = pruneIds(risk.relatedRequirementIds);
      return pruned !== undefined ? { ...risk, relatedRequirementIds: pruned } : risk;
    }),
    conflicts: (brief.conflicts || []).map((c) => ({
      ...c,
      relatedRequirementIds: pruneIds(c.relatedRequirementIds) || [],
    })),
    assumptions: (brief.assumptions || []).map((assumption) => ({
      ...assumption,
      relatedRequirementIds: pruneIds(assumption.relatedRequirementIds) || [],
    })),
    dependencies: sanitizedDependencies,
    testCases: sanitizedTestCases,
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
    const trimmedQuote = req.evidenceQuote?.trim() || '';
    let evidenceStatus = req.evidenceStatus;
    let evidenceVerified = req.evidenceVerified;

    if (isLegacySyntheticScopeChangeQuote(trimmedQuote)) {
      evidenceStatus = 'scope_change_derived';
      evidenceVerified = false;
    } else if (!trimmedQuote) {
      evidenceStatus = 'unverified_needs_review';
      evidenceVerified = false;
    } else if (!evidenceStatus && rawInput) {
      const m = verifyQuoteMatch(trimmedQuote, rawInput);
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

    const resolvedSourceDoc = !trimmedQuote
      ? undefined
      : req.sourceDocument ||
        (evidenceStatus !== 'scope_change_derived'
          ? findSourceDocumentForQuote(trimmedQuote, rawInput)
          : undefined);

    const {
      nfrCategory: _ignoredNfr,
      sourceDocument: _ignoredDoc,
      ...reqRest
    } = req;
    const requirementType = inferRequirementType(req);
    const nfrCategory =
      requirementType === 'Non-Functional' ? inferNfrCategory(req) : undefined;
    const acceptanceCriteria = normalizeOptionalCriteriaList(req.acceptanceCriteria);

    return {
      ...reqRest,
      evidenceQuote: trimmedQuote,
      reqCode: code,
      requirementType,
      ...(nfrCategory ? { nfrCategory } : {}),
      ...(acceptanceCriteria ? { acceptanceCriteria } : {}),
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
    const trimmedQuote = amb.evidenceQuote?.trim() || '';
    let evidenceStatus = amb.evidenceStatus;
    let evidenceVerified = amb.evidenceVerified;
    if (!trimmedQuote) {
      evidenceStatus = 'unverified_needs_review';
      evidenceVerified = false;
    } else if (!evidenceStatus && rawInput) {
      const m = verifyQuoteMatch(trimmedQuote, rawInput);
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

    const resolvedSourceDoc = !trimmedQuote
      ? undefined
      : amb.sourceDocument || findSourceDocumentForQuote(trimmedQuote, rawInput);

    const {
      nfrCategory: _ignoredNfr,
      sourceDocument: _ignoredDoc,
      ...ambRest
    } = amb;
    const requirementType = inferRequirementType(amb);
    const nfrCategory =
      requirementType === 'Non-Functional' ? inferNfrCategory(amb) : undefined;
    const acceptanceCriteria = normalizeOptionalCriteriaList(amb.acceptanceCriteria);
    const suggestedAcceptanceCriteria = normalizeOptionalCriteriaList(
      amb.suggestedAcceptanceCriteria
    );

    return {
      ...ambRest,
      evidenceQuote: trimmedQuote,
      reqCode: code,
      requirementType,
      ...(nfrCategory ? { nfrCategory } : {}),
      ...(acceptanceCriteria ? { acceptanceCriteria } : {}),
      ...(suggestedAcceptanceCriteria ? { suggestedAcceptanceCriteria } : {}),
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
    const normalizedQuote = miss.evidenceQuote?.trim() || undefined;
    const resolvedSourceDoc = normalizedQuote
      ? miss.sourceDocument || findSourceDocumentForQuote(normalizedQuote, rawInput)
      : undefined;
    const requirementType = inferRequirementType(miss);
    const nfrCategory =
      requirementType === 'Non-Functional' ? inferNfrCategory(miss) : undefined;
    const acceptanceCriteria = miss.demotedFromConfirmed
      ? normalizeOptionalCriteriaList(miss.acceptanceCriteria)
      : undefined;
    const {
      acceptanceCriteria: _ignoredCriteria,
      nfrCategory: _ignoredNfr,
      evidenceQuote: _ignoredQuote,
      evidenceVerified: _ignoredVerified,
      evidenceStatus: _ignoredStatus,
      sourceDocument: _ignoredDoc,
      ...missBase
    } = miss;
    const resolvedStatus = normalizedQuote
      ? miss.evidenceStatus ||
        (miss.evidenceVerified === false
          ? ('unverified_needs_review' as const)
          : rawInput
            ? toEvidenceStatus(verifyQuoteMatch(normalizedQuote, rawInput))
            : ('unverified_needs_review' as const))
      : undefined;
    const resolvedVerified = normalizedQuote
      ? miss.evidenceVerified ??
        (resolvedStatus !== undefined && resolvedStatus !== 'unverified_needs_review')
      : undefined;

    return {
      ...missBase,
      reqCode: miss.reqCode || nextCode(),
      requirementType,
      ...(nfrCategory ? { nfrCategory } : {}),
      ...(acceptanceCriteria ? { acceptanceCriteria } : {}),
      classification: miss.classification || ('Missing' as const),
      interpretationConfidence: miss.interpretationConfidence || ('Medium' as const),
      ...(normalizedQuote ? { evidenceQuote: normalizedQuote } : {}),
      ...(resolvedVerified !== undefined ? { evidenceVerified: resolvedVerified } : {}),
      ...(resolvedStatus ? { evidenceStatus: resolvedStatus } : {}),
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

  const seenAssumptionIds = new Set<string>();
  const assumptions: BriefAssumption[] = (brief.assumptions || [])
    .filter((a) => Boolean(a?.statement?.trim() && a?.basis?.trim() && a?.riskIfWrong?.trim()))
    .slice(0, 60)
    .map((assumption, idx) => {
      let nextId = assumption.id?.trim() || `asm-${idx + 1}`;
      while (seenAssumptionIds.has(nextId)) {
        nextId = `asm-${idx + 1}-${seenAssumptionIds.size + 1}`;
      }
      seenAssumptionIds.add(nextId);
      return {
        id: nextId,
        statement: assumption.statement.trim(),
        basis: assumption.basis.trim(),
        riskIfWrong: assumption.riskIfWrong.trim(),
        relatedRequirementIds: Array.from(
          new Set((assumption.relatedRequirementIds || []).filter(Boolean))
        ),
        status: assumption.status || 'pending',
      };
    });

  const seenConstraintIds = new Set<string>();
  const constraints: BriefConstraint[] = (brief.constraints || [])
    .filter((c) => Boolean(c?.statement?.trim() && c?.impact?.trim()))
    .slice(0, 60)
    .map((constraint, idx) => {
      let nextId = constraint.id?.trim() || `con-${idx + 1}`;
      while (seenConstraintIds.has(nextId)) {
        nextId = `con-${idx + 1}-${seenConstraintIds.size + 1}`;
      }
      seenConstraintIds.add(nextId);
      const evidenceQuote = constraint.evidenceQuote?.trim() || undefined;
      const sourceDocument =
        constraint.sourceDocument ||
        (evidenceQuote
          ? findSourceDocumentForQuote(evidenceQuote, rawInput)
          : undefined);
      return {
        id: nextId,
        category: constraint.category?.trim() || 'Technical',
        statement: constraint.statement.trim(),
        impact: constraint.impact.trim(),
        ...(evidenceQuote ? { evidenceQuote } : {}),
        ...(sourceDocument ? { sourceDocument } : {}),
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
    assumptions,
    constraints,
  };

  return sanitizeBriefRelationships(
    migrateRequirementReferences(hydratedBase, legacyMigrations)
  );
}

function countDistinctSentencesForAlignment(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const parts = cleaned
    .split(/(?:\n+|(?<!\d)[.!?;]+(?!\d)\s*)/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12 && tokenizeSemantics(s).length >= 3);
  return parts.length;
}

function countClauseSplitsForAlignment(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const subclauses = cleaned
    .split(/,\s+(?:and|but|while|whereas)\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12 && tokenizeSemantics(s).length >= 3);
  return subclauses.length;
}

interface QuoteAlignmentProfile {
  quote: string;
  norm: string;
  normNoTrailing: string;
  contentCount: number;
  sentences: number;
  clauses: number;
  span: SourceHighlightSpan | null;
}

function buildQuoteAlignmentProfile(
  quote: string,
  rawInput: string
): QuoteAlignmentProfile | null {
  const trimmed = quote.trim();
  if (!trimmed) return null;
  const norm = normalizeForMatch(trimmed);
  const normNoTrailing = norm.replace(/[.!?]+$/, '').trim();
  if (normNoTrailing.length < 12) return null;
  const contentCount = extractGuardTokens(tokenizeSemantics(trimmed)).content.size;
  if (contentCount < 2) return null;

  return {
    quote: trimmed,
    norm,
    normNoTrailing,
    contentCount,
    sentences: countDistinctSentencesForAlignment(trimmed),
    clauses: countClauseSplitsForAlignment(trimmed),
    span: rawInput ? findHighlightSpanInSource(rawInput, trimmed) : null,
  };
}

function hasWordBoundaryContainment(haystack: string, needle: string): boolean {
  let idx = haystack.indexOf(needle);
  while (idx >= 0) {
    const beforeChar = idx > 0 ? haystack[idx - 1] : '';
    const afterIdx = idx + needle.length;
    const afterChar = afterIdx < haystack.length ? haystack[afterIdx] : '';
    const validBefore = !beforeChar || !/[a-z0-9]/i.test(beforeChar);
    const validAfter = !afterChar || !/[a-z0-9]/i.test(afterChar);
    if (validBefore && validAfter) return true;
    idx = haystack.indexOf(needle, idx + 1);
  }
  return false;
}

function areQuotesStrictlyAligned(
  a: QuoteAlignmentProfile,
  b: QuoteAlignmentProfile
): boolean {
  // 1. Exact normalized quote equality
  if (a.normNoTrailing === b.normNoTrailing) {
    return true;
  }

  // 2. Strict bidirectional paraphrase equivalence (enforces >= 85% coverage & polarity/quantifier guards)
  if (
    isStrictParaphraseMatch(a.quote, b.quote) ||
    isStrictParaphraseMatch(b.quote, a.quote)
  ) {
    return true;
  }

  const maxSentences = Math.max(a.sentences, b.sentences);
  const maxClauses = Math.max(a.clauses, b.clauses);

  const minContentCount = Math.min(a.contentCount, b.contentCount);

  // 3. Tight source-span overlap in rawInput
  if (a.span && b.span) {
    const overlap = Math.max(
      0,
      Math.min(a.span.end, b.span.end) - Math.max(a.span.start, b.span.start)
    );
    if (overlap > 0) {
      const lenA = a.span.end - a.span.start;
      const lenB = b.span.end - b.span.start;
      const maxLen = Math.max(lenA, lenB);
      const union = lenA + lenB - overlap;
      const overlapIoU = union > 0 ? overlap / union : 0;
      const overlapMin = overlap / Math.min(lenA, lenB);
      const lenRatio = Math.min(lenA, lenB) / maxLen;

      if (maxSentences >= 2) {
        if (lenRatio >= 0.75 && overlapIoU >= 0.7) {
          return true;
        }
        return false;
      }
      if (maxClauses >= 2) {
        return overlapIoU >= 0.65;
      }
      return (
        overlapIoU >= 0.5 ||
        (overlapMin >= 0.85 &&
          overlapIoU >= 0.25 &&
          maxLen <= 200 &&
          minContentCount >= 3)
      );
    }
  }

  // 4. Single-sentence / single-clause containment fallback when grounded quotes match closely
  const maxNormLen = Math.max(a.normNoTrailing.length, b.normNoTrailing.length);
  const normRatio =
    Math.min(a.normNoTrailing.length, b.normNoTrailing.length) / maxNormLen;
  if (
    maxSentences <= 1 &&
    maxClauses <= 1 &&
    maxNormLen <= 200 &&
    normRatio >= 0.25 &&
    minContentCount >= 3
  ) {
    if (a.normNoTrailing.length >= b.normNoTrailing.length) {
      return hasWordBoundaryContainment(a.normNoTrailing, b.normNoTrailing);
    }
    return hasWordBoundaryContainment(b.normNoTrailing, a.normNoTrailing);
  }

  return false;
}

function buildGroundedRequirementIndex(
  brief: AnalysisBrief,
  rawInput: string
): Array<{ id: string; profile: QuoteAlignmentProfile }> {
  const indexedRequirements: Array<{
    id: string;
    profile: QuoteAlignmentProfile;
  }> = [];

  for (const req of brief.confirmedRequirements) {
    const isGrounded =
      req.evidenceStatus === 'verified_verbatim' ||
      req.evidenceStatus === 'paraphrase_matched';
    if (!isGrounded) continue;
    const profile = buildQuoteAlignmentProfile(req.evidenceQuote, rawInput);
    if (profile) {
      indexedRequirements.push({ id: req.id, profile });
    }
  }

  for (const amb of brief.ambiguousRequirements) {
    const isGrounded =
      amb.evidenceStatus === 'verified_verbatim' ||
      amb.evidenceStatus === 'paraphrase_matched';
    if (!isGrounded) continue;
    const profile = buildQuoteAlignmentProfile(amb.evidenceQuote, rawInput);
    if (profile) {
      indexedRequirements.push({ id: amb.id, profile });
    }
  }

  for (const miss of brief.missingRequirements) {
    const quote = miss.evidenceQuote?.trim();
    if (!quote) continue;
    const isGrounded =
      miss.evidenceStatus === 'verified_verbatim' ||
      miss.evidenceStatus === 'paraphrase_matched' ||
      (miss.evidenceStatus !== 'unverified_needs_review' &&
        miss.evidenceStatus !== 'scope_change_derived' &&
        Boolean(rawInput && verifyQuoteMatch(quote, rawInput) !== 'none'));
    if (!isGrounded) continue;
    const profile = buildQuoteAlignmentProfile(quote, rawInput);
    if (profile) {
      indexedRequirements.push({ id: miss.id, profile });
    }
  }

  return indexedRequirements;
}

function findMatchingRequirementIdsFromIndex(
  quote: string,
  rawInput: string,
  indexedRequirements: Array<{ id: string; profile: QuoteAlignmentProfile }>
): string[] {
  if (indexedRequirements.length === 0) return [];
  const targetProfile = buildQuoteAlignmentProfile(quote, rawInput);
  if (!targetProfile) return [];
  const matchedIds: string[] = [];
  for (const entry of indexedRequirements) {
    if (areQuotesStrictlyAligned(targetProfile, entry.profile)) {
      matchedIds.push(entry.id);
    }
  }
  return matchedIds;
}

/**
 * Computes related requirement IDs for a constraint strictly via verified quote
 * alignment without altering the persisted BriefConstraint schema shape.
 */
export function findRelatedRequirementIdsForConstraint(
  brief: AnalysisBrief,
  constraint: BriefConstraint | Pick<BriefConstraint, 'id' | 'evidenceQuote'>,
  rawInput: string
): string[] {
  const quote = constraint.evidenceQuote?.trim() || '';
  if (!quote || !rawInput) return [];
  if (verifyQuoteMatch(quote, rawInput) === 'none') return [];
  const indexedRequirements = buildGroundedRequirementIndex(brief, rawInput);
  return findMatchingRequirementIdsFromIndex(quote, rawInput, indexedRequirements);
}

/**
 * Applies a risk edit (especially an edited evidenceQuote) and runs conservative
 * deterministic relationship recovery while preserving valid existing manual links.
 */
export function reconcileRiskAfterEvidenceEdit(
  brief: AnalysisBrief,
  riskId: string,
  patch: Partial<ScopeRiskItem>,
  rawInput: string
): AnalysisBrief {
  const existing = brief.scopeRisks.find((r) => r.id === riskId);
  if (!existing) return brief;
  const evaluatedPatch =
    'evidenceQuote' in patch && !('evidenceStatus' in patch)
      ? {
          ...patch,
          ...evaluateEditedEvidence(patch.evidenceQuote || '', rawInput, {
            kind: 'risk',
            previousSourceDocument: existing.sourceDocument,
          }),
        }
      : patch;
  const updatedRisk: ScopeRiskItem = {
    ...existing,
    ...evaluatedPatch,
  };
  if (evaluatedPatch.sourceDocument === undefined && 'sourceDocument' in evaluatedPatch) {
    delete updatedRisk.sourceDocument;
  }
  const baseUpdated: AnalysisBrief = {
    ...brief,
    scopeRisks: brief.scopeRisks.map((r) => (r.id === riskId ? updatedRisk : r)),
  };
  const sanitized = sanitizeBriefRelationships(baseUpdated);
  const targetRisk = sanitized.scopeRisks.find((r) => r.id === riskId);
  if (!targetRisk) return sanitized;

  const isRiskGrounded =
    targetRisk.evidenceStatus === 'verified_verbatim' ||
    targetRisk.evidenceStatus === 'paraphrase_matched';
  if (!isRiskGrounded || !targetRisk.evidenceQuote?.trim()) {
    return sanitized;
  }

  const indexedRequirements = buildGroundedRequirementIndex(sanitized, rawInput);
  const recovered = findMatchingRequirementIdsFromIndex(
    targetRisk.evidenceQuote,
    rawInput,
    indexedRequirements
  );
  if (recovered.length === 0) {
    return sanitized;
  }

  const merged = Array.from(
    new Set([...(targetRisk.relatedRequirementIds || []), ...recovered])
  );
  return {
    ...sanitized,
    scopeRisks: sanitized.scopeRisks.map((r) =>
      r.id === riskId ? { ...r, relatedRequirementIds: merged } : r
    ),
  };
}

export function recoverRiskAndConflictRequirementLinks(
  brief: AnalysisBrief,
  rawInput: string
): AnalysisBrief {
  const indexedRequirements = buildGroundedRequirementIndex(brief, rawInput);

  if (indexedRequirements.length === 0) {
    return brief;
  }

  const findMatchingRequirementIds = (quote: string): string[] =>
    findMatchingRequirementIdsFromIndex(quote, rawInput, indexedRequirements);

  const nextScopeRisks = brief.scopeRisks.map((risk) => {
    const isRiskGrounded =
      risk.evidenceStatus === 'verified_verbatim' ||
      risk.evidenceStatus === 'paraphrase_matched';
    const recovered = isRiskGrounded
      ? findMatchingRequirementIds(risk.evidenceQuote)
      : [];
    if (recovered.length === 0) return risk;
    const merged = Array.from(
      new Set([...(risk.relatedRequirementIds || []), ...recovered])
    );
    return {
      ...risk,
      relatedRequirementIds: merged,
    };
  });

  const nextConflicts = (brief.conflicts || []).map((conflict) => {
    const recoveredFromA = conflict.quoteAVerified
      ? findMatchingRequirementIds(conflict.quoteA)
      : [];
    const recoveredFromB = conflict.quoteBVerified
      ? findMatchingRequirementIds(conflict.quoteB)
      : [];
    const recovered = [...recoveredFromA, ...recoveredFromB];
    if (recovered.length === 0) return conflict;
    const merged = Array.from(
      new Set([...(conflict.relatedRequirementIds || []), ...recovered])
    );
    return {
      ...conflict,
      relatedRequirementIds: merged,
    };
  });

  return {
    ...brief,
    scopeRisks: nextScopeRisks,
    conflicts: nextConflicts,
  };
}

const EXPLICIT_INDECISION_QUOTE_PATTERN =
  /\b(haven'?t decided|have not decided|not decided|undecided|still deciding|to be decided)\b/i;

const UNDECIDED_OUT_OF_SCOPE_PATTERN =
  /\b(undecided|unconfirmed|requires clarification|pending decision|to be decided|not yet decided|haven'?t decided|not decided|tbd)\b/i;

function calibrateReadinessForGaps(
  brief: AnalysisBrief,
  groundedAmbiguousCount: number,
  groundedMissing: AnalysisBrief['missingRequirements'],
  demotedCount: number
): Pick<
  AnalysisBrief,
  'readinessIndex' | 'readinessVerdict' | 'readinessBreakdown'
> {
  const openMissing = groundedMissing.filter((m) => m.status === 'pending');
  const highImpactMissing = openMissing.filter((m) => m.impact === 'High');

  if (
    demotedCount === 0 &&
    highImpactMissing.length < 2 &&
    openMissing.length < 3
  ) {
    return {
      readinessIndex: brief.readinessIndex,
      readinessVerdict: brief.readinessVerdict,
      readinessBreakdown: brief.readinessBreakdown,
    };
  }

  let ceiling = 100;
  if (highImpactMissing.length >= 3 || openMissing.length >= 4) {
    ceiling = 68;
  } else if (highImpactMissing.length >= 2 || openMissing.length >= 3) {
    ceiling = 74;
  } else if (demotedCount > 0) {
    ceiling = 78;
  }

  const nextScore = Math.max(
    20,
    Math.min(ceiling, Math.round(brief.readinessIndex - demotedCount * 6))
  );
  const nextCompleteness = Math.max(
    20,
    Math.min(
      ceiling,
      Math.round(brief.readinessBreakdown.completeness - demotedCount * 8)
    )
  );
  const nextClarity =
    groundedAmbiguousCount >= 2
      ? Math.min(78, brief.readinessBreakdown.clarity)
      : brief.readinessBreakdown.clarity;

  let nextVerdict = brief.readinessVerdict;
  if (nextScore < 80 && /ready for scoping/i.test(nextVerdict)) {
    if (nextScore >= 65) nextVerdict = 'Conditionally Ready';
    else if (nextScore >= 45) nextVerdict = 'Needs Clarification';
    else nextVerdict = 'Discovery Required';
  }

  return {
    readinessIndex: nextScore,
    readinessVerdict: nextVerdict,
    readinessBreakdown: {
      ...brief.readinessBreakdown,
      clarity: nextClarity,
      completeness: nextCompleteness,
    },
  };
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

    if (
      req.evidenceQuote &&
      EXPLICIT_INDECISION_QUOTE_PATTERN.test(req.evidenceQuote)
    ) {
      const canKeepId =
        !usedMissingIds.has(req.id) && !usedAmbiguousIds.has(req.id);
      const demotedId = canKeepId ? req.id : `miss-unverified-${req.id}`;
      usedMissingIds.add(demotedId);
      if (demotedId !== req.id) {
        idMigrations.set(req.id, demotedId);
      }
      const match = verifyQuoteMatch(req.evidenceQuote, rawInput);
      const sourceDocument =
        req.sourceDocument || findSourceDocumentForQuote(req.evidenceQuote, rawInput);

      promotedToMissing.push({
        id: demotedId,
        ...(req.reqCode ? { reqCode: req.reqCode } : {}),
        title: req.title,
        description: req.description,
        rationale:
          'Client source indicates this decision is still undecided; preserved as a missing/unconfirmed specification requiring clarification.',
        impact: req.priority === 'Must-Have' ? 'High' : 'Medium',
        category: req.category,
        ...(req.requirementType ? { requirementType: req.requirementType } : {}),
        ...(req.nfrCategory ? { nfrCategory: req.nfrCategory } : {}),
        classification: 'Missing',
        interpretationConfidence: 'Medium',
        evidenceQuote: req.evidenceQuote,
        evidenceVerified: match !== 'none',
        evidenceStatus: toEvidenceStatus(match),
        ...(sourceDocument ? { sourceDocument } : {}),
        demotedFromConfirmed: false,
        originalPriority: req.priority,
        status: 'pending',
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
        ...(req.requirementType ? { requirementType: req.requirementType } : {}),
        ...(req.nfrCategory ? { nfrCategory: req.nfrCategory } : {}),
        ...(req.acceptanceCriteria
          ? { acceptanceCriteria: req.acceptanceCriteria }
          : {}),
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
    (miss) => {
      const { acceptanceCriteria: _stripMissingCriteria, ...rest } = miss;
      return {
        ...rest,
        ...(miss.demotedFromConfirmed && miss.acceptanceCriteria
          ? { acceptanceCriteria: miss.acceptanceCriteria }
          : {}),
        classification: 'Missing' as const,
        interpretationConfidence: miss.interpretationConfidence || ('Medium' as const),
      };
    }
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

  // Ground AI-extracted constraints strictly against rawInput so ungrounded claims are rejected
  const groundedConstraints: BriefConstraint[] = (brief.constraints || [])
    .slice(0, 10)
    .flatMap((constraint) => {
      const quote = constraint.evidenceQuote?.trim() || '';
      if (!quote) return [];
      const directMatch = verifyQuoteMatch(quote, rawInput);
      if (directMatch !== 'none') {
        const sourceDocument =
          constraint.sourceDocument || findSourceDocumentForQuote(quote, rawInput);
        return [
          {
            ...constraint,
            evidenceQuote: quote,
            ...(sourceDocument ? { sourceDocument } : {}),
          },
        ];
      }
      const rescued = findBestMatchingExcerpt(
        [constraint.statement, quote],
        rawInput,
        quote
      );
      if (!rescued) return [];
      const sourceDocument =
        constraint.sourceDocument || findSourceDocumentForQuote(rescued, rawInput);
      return [
        {
          ...constraint,
          evidenceQuote: rescued,
          ...(sourceDocument ? { sourceDocument } : {}),
        },
      ];
    });

  const groundedAssumptions: BriefAssumption[] = (brief.assumptions || []).slice(
    0,
    10
  );

  const filteredOutOfScope = (brief.outOfScope || []).filter(
    (item) => !UNDECIDED_OUT_OF_SCOPE_PATTERN.test(item)
  );
  const calibratedReadiness = calibrateReadinessForGaps(
    brief,
    groundedAmbiguous.filter((a) => a.status === 'pending').length,
    groundedMissing,
    promotedToMissing.length
  );

  const migrated = migrateRequirementReferences(
    {
      ...brief,
      ...calibratedReadiness,
      outOfScope: filteredOutOfScope,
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
      assumptions: groundedAssumptions,
      constraints: groundedConstraints,
    },
    idMigrations
  );

  const enriched = recoverRiskAndConflictRequirementLinks(migrated, rawInput);

  return hydrateLegacyBriefMetadata(enriched, rawInput);
}
