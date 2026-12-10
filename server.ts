import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { groundBriefEvidence, groundConflictsEvidence } from './src/lib/evidence.ts';
import {
  AnalysisBriefSchema,
  BriefConflictSchema,
  GeneratedTestCaseSchema,
  RequirementDependencySchema,
  ScopeChangeProposalSchema,
  validateAnalysisBrief,
} from './src/lib/validation.ts';
import {
  ClientPortalSubmissionSchema,
  createPortalSession,
  CreatePortalSessionSchema,
  getPortalSessionsForProject,
  getPublicPortalDto,
  markPortalSessionSynced,
  revokePortalSession,
  submitClientPortalFeedback,
} from './server/portalStore.ts';
import {
  ParseFilesRequestSchema,
  parseUploadedDocuments,
} from './server/documentParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '15mb' }));

const AnalyzeRequestSchema = z.object({
  rawInput: z
    .string()
    .trim()
    .min(20, 'Please paste at least 20 characters of client context or project requirements.')
    .max(50000, 'Input exceeds the 50,000 character limit.'),
  projectTitleHint: z.string().trim().max(160).optional(),
  clientNameHint: z.string().trim().max(160).optional(),
});

const ANALYSIS_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    projectTitle: {
      type: Type.STRING,
      description: 'Concise, executive project title.',
    },
    clientName: {
      type: Type.STRING,
      description: 'Client organization or stakeholder name inferred from text or hint.',
    },
    executiveSummary: {
      type: Type.STRING,
      description: '2-4 sentence executive synthesis of the project intent and business goal.',
    },
    projectObjectives: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3-5 clear, measurable business and product objectives derived from the client request.',
    },
    targetUsers: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Primary user personas or customer segments.',
    },
    inScope: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Explicitly included capabilities and boundaries.',
    },
    outOfScope: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Recommended exclusions or phase-2 items to prevent scope creep.',
    },
    readinessIndex: {
      type: Type.INTEGER,
      description: 'Project Readiness Index from 0 to 100 based on clarity, completeness, and scoping readiness.',
    },
    readinessVerdict: {
      type: Type.STRING,
      description: 'Short verdict label such as "Discovery Required", "Needs Clarification", "Conditionally Ready", or "Ready for Scoping".',
    },
    readinessRationale: {
      type: Type.STRING,
      description: 'Concise 2-sentence explanation justifying the Readiness Index score.',
    },
    readinessBreakdown: {
      type: Type.OBJECT,
      properties: {
        clarity: { type: Type.INTEGER, description: '0-100 clarity of stated goals and constraints.' },
        completeness: { type: Type.INTEGER, description: '0-100 coverage of essential technical and product areas.' },
        feasibility: { type: Type.INTEGER, description: '0-100 technical and timeline feasibility.' },
        alignment: { type: Type.INTEGER, description: '0-100 internal consistency across client statements.' },
      },
      required: ['clarity', 'completeness', 'feasibility', 'alignment'],
    },
    confirmedRequirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          category: { type: Type.STRING },
          priority: { type: Type.STRING, description: 'Must-Have, Should-Have, or Nice-to-Have' },
          evidenceQuote: { type: Type.STRING, description: 'Exact verbatim quote from the client text supporting this requirement.' },
          classification: { type: Type.STRING, description: 'Explicit if directly stated by the client, or Inferred if derived from context.' },
          interpretationConfidence: { type: Type.STRING, description: 'Model-estimated interpretation confidence: High, Medium, or Low.' },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'title', 'description', 'category', 'priority', 'evidenceQuote', 'classification', 'interpretationConfidence', 'status'],
      },
    },
    ambiguousRequirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          ambiguityReason: { type: Type.STRING },
          suggestedInterpretation: { type: Type.STRING },
          evidenceQuote: { type: Type.STRING, description: 'Exact verbatim quote containing the vague or conflicting wording.' },
          classification: { type: Type.STRING, description: 'Explicit or Inferred' },
          interpretationConfidence: { type: Type.STRING, description: 'High, Medium, or Low' },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'title', 'description', 'ambiguityReason', 'suggestedInterpretation', 'evidenceQuote', 'classification', 'interpretationConfidence', 'status'],
      },
    },
    missingRequirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          rationale: { type: Type.STRING },
          impact: { type: Type.STRING, description: 'High, Medium, or Low' },
          category: { type: Type.STRING },
          interpretationConfidence: { type: Type.STRING, description: 'High, Medium, or Low' },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'title', 'description', 'rationale', 'impact', 'category', 'interpretationConfidence', 'status'],
      },
    },
    prioritisedQuestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          question: { type: Type.STRING },
          priority: { type: Type.STRING, description: 'P0, P1, or P2' },
          targetStakeholder: { type: Type.STRING },
          context: { type: Type.STRING },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'question', 'priority', 'targetStakeholder', 'context', 'status'],
      },
    },
    functionalDeliverables: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          acceptanceCriteria: { type: Type.STRING },
          phase: {
            type: Type.STRING,
            description: 'Phase 1: Foundation, Phase 2: Core Build, or Phase 3: Launch',
          },
          completed: { type: Type.BOOLEAN },
        },
        required: ['id', 'title', 'description', 'acceptanceCriteria', 'phase', 'completed'],
      },
    },
    riskRadar: {
      type: Type.ARRAY,
      description: 'Exactly 6 risk dimensions for the Scope Risk Radar, each scored 0-100 where higher score means higher risk exposure.',
      items: {
        type: Type.OBJECT,
        properties: {
          axis: { type: Type.STRING },
          score: { type: Type.INTEGER },
          summary: { type: Type.STRING },
        },
        required: ['axis', 'score', 'summary'],
      },
    },
    scopeRisks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          dimension: { type: Type.STRING },
          severity: { type: Type.STRING, description: 'High, Medium, or Low' },
          likelihood: { type: Type.STRING, description: 'High, Medium, or Low' },
          mitigation: { type: Type.STRING },
          evidenceQuote: { type: Type.STRING },
          status: { type: Type.STRING, description: 'Always initialize as pending' },
        },
        required: ['id', 'title', 'dimension', 'severity', 'likelihood', 'mitigation', 'evidenceQuote', 'status'],
      },
    },
    conflicts: {
      type: Type.ARRAY,
      description: 'Genuine contradictions or conflicting statements within the client input. Return empty array if no credible conflict exists.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          statementA: { type: Type.STRING },
          quoteA: { type: Type.STRING, description: 'Exact verbatim quote for statement A.' },
          statementB: { type: Type.STRING },
          quoteB: { type: Type.STRING, description: 'Exact verbatim quote for statement B.' },
          explanation: { type: Type.STRING },
          severity: { type: Type.STRING, description: 'Critical, High, Medium, or Low' },
          coexistencePossible: { type: Type.BOOLEAN, description: 'True if the two statements might coexist under role/condition separation rather than being strictly mutually exclusive.' },
          relatedRequirementIds: { type: Type.ARRAY, items: { type: Type.STRING } },
          suggestedQuestion: { type: Type.STRING },
          resolutionStatus: { type: Type.STRING, description: 'Always initialize as unresolved' },
        },
        required: [
          'id',
          'title',
          'statementA',
          'quoteA',
          'statementB',
          'quoteB',
          'explanation',
          'severity',
          'coexistencePossible',
          'relatedRequirementIds',
          'suggestedQuestion',
          'resolutionStatus',
        ],
      },
    },
    dependencies: {
      type: Type.ARRAY,
      description: 'Logical and technical dependencies between extracted requirements or key architectural components.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          sourceId: { type: Type.STRING, description: 'ID of the requirement or component that has this dependency.' },
          targetId: { type: Type.STRING, description: 'ID of another requirement or technical component ID (e.g., comp-auth, comp-payments).' },
          targetLabel: { type: Type.STRING, description: 'Human-readable label if targetId is a technical component rather than a requirement ID.' },
          relationType: { type: Type.STRING, description: 'requires, blocks, conflicts_with, or relates_to' },
          reason: { type: Type.STRING },
        },
        required: ['id', 'sourceId', 'targetId', 'relationType', 'reason'],
      },
    },
  },
  required: [
    'projectTitle',
    'clientName',
    'executiveSummary',
    'projectObjectives',
    'targetUsers',
    'inScope',
    'outOfScope',
    'readinessIndex',
    'readinessVerdict',
    'readinessRationale',
    'readinessBreakdown',
    'confirmedRequirements',
    'ambiguousRequirements',
    'missingRequirements',
    'prioritisedQuestions',
    'functionalDeliverables',
    'riskRadar',
    'scopeRisks',
    'conflicts',
    'dependencies',
  ],
};

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function generateWithRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message : String(error);
      const isNonRetryable =
        msg.includes('API_KEY_INVALID') ||
        msg.includes('PERMISSION_DENIED') ||
        msg.includes('400') ||
        msg.includes('403') ||
        msg.includes('404');
      if (isNonRetryable || attempt === maxRetries) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'clarivo-api' });
});

app.post('/api/analyze', async (req, res) => {
  const parsedBody = AnalyzeRequestSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: parsedBody.error.issues[0]?.message || 'Invalid request payload.',
    });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const { rawInput, projectTitleHint, clientNameHint } = parsedBody.data;

  const systemInstruction = [
    'You are CLARIVO, a principal software solutions architect and requirement intelligence analyst.',
    'Your task is to transform raw, often vague client emails, Slack messages, or project requests into a rigorous, evidence-backed, editable engineering & product brief.',
    'Strict evidence rules:',
    '- Every confirmed requirement, ambiguous requirement, and scope risk MUST include an exact, verbatim evidenceQuote copied directly from the client input.',
    '- Do NOT invent client promises that do not exist in the input. Any critical gap not stated by the client belongs in missingRequirements.',
    '- Ambiguous requirements must highlight vague adjectives ("fast", "modern", "scalable", "AI-powered", "simple", "soon", "seamless"), contradictory expectations, or unquantified metrics.',
    '- Missing requirements must uncover omitted non-functional, security, auth, data migration, integration, hosting, compliance, or edge-case specifications.',
    '- Prioritised questions must be sharp, non-generic discovery questions ranked P0 (blocking scope/architecture), P1 (needed before sprint 1), or P2 (detail refinement).',
    '- Include 3-5 concrete projectObjectives summarizing measurable client goals.',
    '- Functional deliverables must include at least 3 concrete, verifiable build milestones across Phase 1: Foundation, Phase 2: Core Build, and Phase 3: Launch, with clear acceptanceCriteria and completed initialized to false.',
    '- riskRadar MUST contain exactly 6 axes: "Ambiguity Exposure", "Scope Creep", "Technical Complexity", "Timeline Pressure", "Integration Risk", and "Security & Compliance", each scored 0-100.',
    '- Set classification to "Explicit" only when directly stated, or "Inferred" when implied by context.',
    '- Set interpretationConfidence ("High", "Medium", or "Low") honestly based on how unambiguous the quote is.',
    '- Detect genuine contradictions or tensions in conflicts[]. Do NOT flag normal feature variety as a conflict. Only include real logical conflicts (and set coexistencePossible: true if conditional scoping could allow both). Each conflict must cite exact quoteA and quoteB from the input and set resolutionStatus to "unresolved".',
    '- Identify 3-8 meaningful technical/functional relationships in dependencies[] linking confirmed/ambiguous requirement IDs (sourceId) to prerequisite requirement IDs or technical component nodes (targetId + targetLabel).',
    '- Set all item status fields to "pending".',
    '- Calibrate readinessIndex (0-100) honestly: vague 1-paragraph emails usually score 25-55; detailed specs score 65-88.',
  ].join('\n');

  const userPrompt = [
    projectTitleHint ? `Project Title Hint: ${projectTitleHint}` : null,
    clientNameHint ? `Client / Stakeholder Hint: ${clientNameHint}` : null,
    '--- BEGIN CLIENT REQUEST ---',
    rawInput,
    '--- END CLIENT REQUEST ---',
  ]
    .filter(Boolean)
    .join('\n');

  const runAnalysisCall = async () => {
    try {
      return await generateWithRetry(() =>
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: userPrompt,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: ANALYSIS_RESPONSE_SCHEMA,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        })
      );
    } catch (primaryErr) {
      const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      const isTransientDemand =
        msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429');
      if (!isTransientDemand) {
        throw primaryErr;
      }
      return await generateWithRetry(
        () =>
          ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: userPrompt,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: ANALYSIS_RESPONSE_SCHEMA,
            },
          }),
        2
      );
    }
  };

  try {
    const response = await runAnalysisCall();

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({
        error: 'Gemini returned an empty response. Please try analyzing again.',
      });
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      res.status(502).json({
        error: 'AI returned malformed JSON output. Please retry the analysis.',
      });
      return;
    }

    const validated = validateAnalysisBrief(parsedJson);
    if (!validated.success) {
      res.status(502).json({
        error: validated.error,
      });
      return;
    }

    const groundedBrief = groundBriefEvidence(validated.data, rawInput);
    res.json({ brief: groundedBrief });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[CLARIVO /api/analyze error]:', message);

    if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
      res.status(403).json({
        error:
          'Gemini API key was rejected. Please verify GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }
    if (message.includes('RESOURCE_EXHAUSTED') || message.includes('429')) {
      res.status(429).json({
        error: 'Gemini API rate limit reached. Please wait a moment and try again.',
      });
      return;
    }
    if (message.includes('503') || message.includes('UNAVAILABLE')) {
      res.status(503).json({
        error: 'Gemini service is temporarily experiencing high demand. Please retry in a few seconds.',
      });
      return;
    }

    res.status(500).json({
      error: `Requirement analysis failed: ${message}`,
    });
  }
});

const ConflictDetectRequestSchema = z.object({
  rawInput: z.string().trim().min(20).max(50000),
  brief: AnalysisBriefSchema,
});

const CONFLICTS_ONLY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    conflicts: ANALYSIS_RESPONSE_SCHEMA.properties.conflicts,
  },
  required: ['conflicts'],
};

app.post('/api/conflicts/detect', async (req, res) => {
  const parsedBody = ConflictDetectRequestSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: parsedBody.error.issues[0]?.message || 'Invalid conflict detection payload.',
    });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const { rawInput, brief } = parsedBody.data;
  const reqCatalog = [
    ...brief.confirmedRequirements.map((r) => `${r.id} (${r.reqCode || r.id}): ${r.title} — "${r.evidenceQuote}"`),
    ...brief.ambiguousRequirements.map((r) => `${r.id} (${r.reqCode || r.id}): ${r.title} — "${r.evidenceQuote}"`),
  ].join('\n');

  const systemInstruction = [
    'You are CLARIVO Conflict Intelligence.',
    'Analyze the client request and extracted requirements to detect genuine contradictions or competing constraints (security vs open access, aggressive deadline vs heavy compliance/ERP scope, mutually exclusive UX rules).',
    'Rules:',
    '- Do NOT classify every difference as a contradiction. Distinguish genuine logical conflicts from requirements that can coexist under different roles or phases (set coexistencePossible accordingly).',
    '- quoteA and quoteB MUST be exact verbatim substrings copied from the original client input.',
    '- Include relatedRequirementIds referencing IDs from the provided requirement catalog.',
    '- Set resolutionStatus to "unresolved".',
  ].join('\n');

  const prompt = [
    `Project: ${brief.projectTitle} (${brief.clientName})`,
    'Extracted Requirements Catalog:',
    reqCatalog || 'None',
    '--- BEGIN ORIGINAL CLIENT INPUT ---',
    rawInput,
    '--- END ORIGINAL CLIENT INPUT ---',
  ].join('\n');

  try {
    const response = await generateWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: CONFLICTS_ONLY_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ error: 'Gemini returned an empty conflict response.' });
      return;
    }

    const parsedJson = JSON.parse(rawText) as { conflicts?: unknown };
    const validatedConflicts = z.array(BriefConflictSchema).safeParse(parsedJson?.conflicts ?? []);
    if (!validatedConflicts.success) {
      res.status(502).json({ error: 'Conflict scan output failed structural validation.' });
      return;
    }

    const grounded = groundConflictsEvidence(validatedConflicts.data, rawInput);
    res.json({ conflicts: grounded });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[CLARIVO /api/conflicts/detect error]:', message);
    res.status(500).json({ error: `Conflict detection failed: ${message}` });
  }
});

const ChangeImpactRequestSchema = z.object({
  brief: AnalysisBriefSchema,
  proposedChange: z
    .string()
    .trim()
    .min(10, 'Describe the proposed scope change in at least 10 characters.')
    .max(6000),
  targetRequirementId: z.string().trim().max(128).optional(),
});

const CHANGE_IMPACT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    originalScopeSummary: { type: Type.STRING },
    impactSeverity: { type: Type.STRING, description: 'Low, Medium, High, or Critical' },
    impactSummary: { type: Type.STRING },
    impactedRequirementDetails: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          impactReason: { type: Type.STRING },
        },
        required: ['id', 'title', 'impactReason'],
      },
    },
    newRequirements: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          category: { type: Type.STRING },
          priority: { type: Type.STRING, description: 'Must-Have, Should-Have, or Nice-to-Have' },
        },
        required: ['title', 'description', 'category', 'priority'],
      },
    },
    affectedDependencies: { type: Type.ARRAY, items: { type: Type.STRING } },
    riskChanges: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          dimension: { type: Type.STRING },
          severity: { type: Type.STRING, description: 'High, Medium, or Low' },
          mitigation: { type: Type.STRING },
        },
        required: ['title', 'dimension', 'severity', 'mitigation'],
      },
    },
    deliverablesAffected: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          deliverableId: { type: Type.STRING },
          title: { type: Type.STRING },
          modificationNeeded: { type: Type.STRING },
        },
        required: ['title', 'modificationNeeded'],
      },
    },
    timelineAndComplexityImpact: { type: Type.STRING },
    clarificationQuestions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          priority: { type: Type.STRING, description: 'P0, P1, or P2' },
          targetStakeholder: { type: Type.STRING },
          context: { type: Type.STRING },
        },
        required: ['question', 'priority', 'targetStakeholder', 'context'],
      },
    },
    recommendedActions: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'originalScopeSummary',
    'impactSeverity',
    'impactSummary',
    'impactedRequirementDetails',
    'newRequirements',
    'affectedDependencies',
    'riskChanges',
    'deliverablesAffected',
    'timelineAndComplexityImpact',
    'clarificationQuestions',
    'recommendedActions',
  ],
};

app.post('/api/change-impact', async (req, res) => {
  const parsedBody = ChangeImpactRequestSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: parsedBody.error.issues[0]?.message || 'Invalid change impact request.',
    });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const { brief, proposedChange, targetRequirementId } = parsedBody.data;
  const targetReq = targetRequirementId
    ? [...brief.confirmedRequirements, ...brief.ambiguousRequirements].find(
        (r) => r.id === targetRequirementId
      )
    : undefined;

  const systemInstruction = [
    'You are CLARIVO Scope Change Impact Architect.',
    'Analyze a proposed client change or requirement modification against the existing project brief.',
    'Identify impacted existing requirements (reference their exact IDs), newly introduced requirements, technical dependencies affected, escalated/new risks, deliverables requiring updates, timeline & complexity impact, and client clarification questions.',
    'Classify impactSeverity honestly as Low, Medium, High, or Critical.',
  ].join('\n');

  const prompt = [
    `Project: ${brief.projectTitle} (${brief.clientName})`,
    `Executive Summary: ${brief.executiveSummary}`,
    `In Scope: ${brief.inScope.join(' | ')}`,
    `Out of Scope: ${brief.outOfScope.join(' | ') || 'None'}`,
    targetReq
      ? `Target Existing Requirement (${targetReq.id}): ${targetReq.title} — ${targetReq.description}`
      : 'Target Scope: General scope addition / modification',
    'Existing Requirements:',
    ...brief.confirmedRequirements.map((r) => `- ${r.id} (${r.reqCode || r.id}, ${r.priority}, ${r.status}): ${r.title} — ${r.description}`),
    ...brief.ambiguousRequirements.map((r) => `- ${r.id} (${r.reqCode || r.id}, Ambiguous): ${r.title} — ${r.description}`),
    'Existing Deliverables:',
    ...brief.functionalDeliverables.map((d) => `- ${d.id} (${d.phase}): ${d.title}`),
    'Existing Risks:',
    ...brief.scopeRisks.map((r) => `- ${r.id} (${r.dimension}, ${r.severity}): ${r.title}`),
    '--- PROPOSED CLIENT CHANGE ---',
    proposedChange,
  ].join('\n');

  try {
    const response = await generateWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: CHANGE_IMPACT_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ error: 'Gemini returned an empty change impact response.' });
      return;
    }

    const parsedJson = JSON.parse(rawText);
    const candidate = {
      id: `chg-${Date.now()}`,
      createdAt: new Date().toISOString(),
      targetRequirementId: targetRequirementId || undefined,
      proposedChange,
      status: 'pending' as const,
      ...parsedJson,
    };

    const validated = ScopeChangeProposalSchema.safeParse(candidate);
    if (!validated.success) {
      res.status(502).json({ error: 'Change impact analysis failed structural validation.' });
      return;
    }

    res.json({ proposal: validated.data });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[CLARIVO /api/change-impact error]:', message);
    res.status(500).json({ error: `Change impact analysis failed: ${message}` });
  }
});

const DependencySuggestRequestSchema = z.object({
  brief: AnalysisBriefSchema,
});

const DEPENDENCIES_ONLY_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    dependencies: ANALYSIS_RESPONSE_SCHEMA.properties.dependencies,
  },
  required: ['dependencies'],
};

app.post('/api/dependencies/suggest', async (req, res) => {
  const parsedBody = DependencySuggestRequestSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: parsedBody.error.issues[0]?.message || 'Invalid dependency mapping request.',
    });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const { brief } = parsedBody.data;
  const catalog = [
    ...brief.confirmedRequirements.map(
      (r) => `- ${r.id} (${r.reqCode || r.id}): ${r.title} [${r.category}] — ${r.description}`
    ),
    ...brief.ambiguousRequirements.map(
      (r) => `- ${r.id} (${r.reqCode || r.id}): ${r.title} [Ambiguous] — ${r.description}`
    ),
    ...brief.missingRequirements.map(
      (m) => `- ${m.id} (${m.reqCode || m.id}): ${m.title} [Missing/${m.category}]`
    ),
  ].join('\n');

  const systemInstruction = [
    'You are CLARIVO Dependency Architect.',
    'Map directional dependencies between requirements and technical components.',
    'Use exact requirement IDs from the provided catalog for sourceId, and either another requirement ID or a clean component ID (e.g. "comp-auth", "comp-payment-gateway", "comp-erp-sync") with targetLabel.',
    'Use relationType: "requires", "blocks", "conflicts_with", or "relates_to".',
  ].join('\n');

  try {
    const response = await generateWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Project: ${brief.projectTitle}\nRequirements:\n${catalog}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: DEPENDENCIES_ONLY_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ error: 'Gemini returned an empty dependency response.' });
      return;
    }

    const parsedJson = JSON.parse(rawText) as { dependencies?: unknown };
    const validated = z
      .array(RequirementDependencySchema)
      .safeParse(parsedJson?.dependencies ?? []);
    if (!validated.success) {
      res.status(502).json({ error: 'Dependency mapping failed structural validation.' });
      return;
    }

    res.json({ dependencies: validated.data });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[CLARIVO /api/dependencies/suggest error]:', message);
    res.status(500).json({ error: `Dependency mapping failed: ${message}` });
  }
});

const TestCaseGenerateRequestSchema = z.object({
  brief: AnalysisBriefSchema,
  requirementIds: z.array(z.string().min(1)).max(25).optional(),
});

const TEST_CASES_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    testCases: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          relatedReqId: { type: Type.STRING },
          relatedReqCode: { type: Type.STRING },
          title: { type: Type.STRING },
          preconditions: { type: Type.STRING },
          acceptanceCriteria: { type: Type.ARRAY, items: { type: Type.STRING } },
          steps: { type: Type.ARRAY, items: { type: Type.STRING } },
          expectedResult: { type: Type.STRING },
          priority: {
            type: Type.STRING,
            description: 'Must-Have, Should-Have, or Nice-to-Have',
          },
        },
        required: [
          'relatedReqId',
          'relatedReqCode',
          'title',
          'preconditions',
          'acceptanceCriteria',
          'steps',
          'expectedResult',
          'priority',
        ],
      },
    },
  },
  required: ['testCases'],
};

app.post('/api/test-cases/generate', async (req, res) => {
  const parsedBody = TestCaseGenerateRequestSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({
      error: parsedBody.error.issues[0]?.message || 'Invalid test case generation request.',
    });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const { brief, requirementIds } = parsedBody.data;
  const allReqs = [
    ...brief.confirmedRequirements.map((r, i) => ({
      id: r.id,
      reqCode: r.reqCode || `REQ-${String(i + 1).padStart(3, '0')}`,
      title: r.title,
      description: r.description,
      priority: r.priority,
      status: r.status,
    })),
    ...brief.ambiguousRequirements.map((a, i) => ({
      id: a.id,
      reqCode:
        a.reqCode ||
        `REQ-${String(brief.confirmedRequirements.length + i + 1).padStart(3, '0')}`,
      title: a.title,
      description: `${a.description} (Note: ${a.suggestedInterpretation})`,
      priority: 'Should-Have' as const,
      status: a.status,
    })),
  ];

  const targetReqs =
    requirementIds && requirementIds.length > 0
      ? allReqs.filter((r) => requirementIds.includes(r.id))
      : allReqs.filter((r) => r.status === 'approved').length > 0
        ? allReqs.filter((r) => r.status === 'approved')
        : allReqs.filter((r) => r.status !== 'rejected').slice(0, 6);

  if (targetReqs.length === 0) {
    res.status(400).json({
      error: 'No eligible requirements found to generate test cases.',
    });
    return;
  }

  const reqPromptList = targetReqs
    .slice(0, 12)
    .map(
      (r) =>
        `- ID: ${r.id} | Code: ${r.reqCode} | Priority: ${r.priority} | Title: ${r.title} | Spec: ${r.description}`
    )
    .join('\n');

  const systemInstruction = [
    'You are CLARIVO QA & Acceptance Criteria Architect.',
    'Generate practical, edge-case-aware QA verification test cases and testable acceptance criteria linked directly to the provided requirement IDs.',
    'Rules:',
    '- Generate 1-2 high-value test cases per requirement (cover happy path and key boundary/error/security cases).',
    '- Copy relatedReqId and relatedReqCode verbatim from the provided list.',
    '- Keep preconditions, steps, acceptanceCriteria, and expectedResult concrete and verifiable.',
  ].join('\n');

  try {
    const response = await generateWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Project: ${brief.projectTitle} (${brief.clientName})\nTarget Requirements:\n${reqPromptList}`,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: TEST_CASES_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ error: 'Gemini returned an empty test case response.' });
      return;
    }

    const parsedJson = JSON.parse(rawText) as { testCases?: unknown[] };
    const rawCases = Array.isArray(parsedJson?.testCases) ? parsedJson.testCases : [];
    const hydrated = rawCases.map((tc, idx) => ({
      ...(typeof tc === 'object' && tc !== null ? tc : {}),
      id: `tc-${Date.now()}-${idx}`,
      testCaseCode: `TEST-${String(idx + 1).padStart(3, '0')}`,
      status: 'pending',
      aiGenerated: true,
      executionStatus: 'not_executed',
    }));

    const validated = z.array(GeneratedTestCaseSchema).safeParse(hydrated);
    if (!validated.success) {
      res.status(502).json({ error: 'Generated test cases failed structural validation.' });
      return;
    }

    res.json({ testCases: validated.data });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    console.error('[CLARIVO /api/test-cases/generate error]:', message);
    res.status(500).json({ error: `Test case generation failed: ${message}` });
  }
});

// --- Client Approval Portal Endpoints ---
app.post('/api/portal/create', (req, res) => {
  const parsed = CreatePortalSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid portal link request.',
    });
    return;
  }
  const session = createPortalSession(parsed.data);
  res.status(201).json({
    session: {
      token: session.token,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      revoked: session.revoked,
    },
  });
});

app.get('/api/portal/status/:projectId', (req, res) => {
  const projectId = String(req.params.projectId || '').trim();
  if (!projectId) {
    res.status(400).json({ error: 'Project ID required.' });
    return;
  }
  const sessions = getPortalSessionsForProject(projectId).map((s) => ({
    token: s.token,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    revoked: s.revoked,
    syncedToBriefAt: s.syncedToBriefAt,
    submission: s.submission,
  }));
  res.json({ sessions });
});

app.post('/api/portal/revoke', (req, res) => {
  const schema = z.object({
    token: z.string().min(16).max(128),
    projectId: z.string().min(1).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid revoke request.' });
    return;
  }
  const revoked = revokePortalSession(parsed.data.token, parsed.data.projectId);
  if (!revoked) {
    res.status(404).json({ error: 'Portal link not found for this project.' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/portal/mark-synced', (req, res) => {
  const schema = z.object({
    token: z.string().min(16).max(128),
    projectId: z.string().min(1).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sync confirmation.' });
    return;
  }
  markPortalSessionSynced(parsed.data.token, parsed.data.projectId);
  res.json({ ok: true });
});

app.get('/api/portal/:token', (req, res) => {
  const token = String(req.params.token || '').trim();
  const lookup = getPublicPortalDto(token);
  if (lookup.status === 'not_found') {
    res.status(404).json({ error: 'Client approval link not found.' });
    return;
  }
  if (lookup.status === 'revoked') {
    res.status(410).json({
      error: 'This client approval link has been revoked by the project owner.',
    });
    return;
  }
  if (lookup.status === 'expired') {
    res.status(410).json({ error: 'This client approval link has expired.' });
    return;
  }
  res.json({ portal: lookup.dto });
});

app.post('/api/portal/:token/submit', (req, res) => {
  const token = String(req.params.token || '').trim();
  const parsed = ClientPortalSubmissionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid client review payload.',
    });
    return;
  }
  const result = submitClientPortalFeedback(token, parsed.data);
  if (!result.ok) {
    res.status(result.code).json({ error: result.error });
    return;
  }
  res.json({ submission: result.submission });
});

// --- Multi-Format Document Intake Parser ---
app.post('/api/intake/parse-files', async (req, res) => {
  const parsed = ParseFilesRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid file upload payload.',
    });
    return;
  }

  try {
    const documents = await parseUploadedDocuments(parsed.data.files);
    res.json({ documents });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to parse uploaded files.';
    res.status(400).json({ error: message });
  }
});

// --- Intelligent Question Answer Re-evaluation ---
const QuestionReevaluateSchema = z.object({
  brief: AnalysisBriefSchema,
  questionId: z.string().min(1),
  answerText: z.string().trim().min(2).max(4000),
});

const QUESTION_REEVAL_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    relatedRequirementIds: { type: Type.ARRAY, items: { type: Type.STRING } },
    impactSummary: { type: Type.STRING },
    ambiguityUpdates: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          ambiguityId: { type: Type.STRING },
          clarificationNote: { type: Type.STRING },
        },
        required: ['ambiguityId', 'clarificationNote'],
      },
    },
    riskUpdates: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          riskId: { type: Type.STRING },
          updatedMitigationNote: { type: Type.STRING },
        },
        required: ['riskId', 'updatedMitigationNote'],
      },
    },
    resolvedConflictIds: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: [
    'relatedRequirementIds',
    'impactSummary',
    'ambiguityUpdates',
    'riskUpdates',
    'resolvedConflictIds',
  ],
};

app.post('/api/questions/reevaluate', async (req, res) => {
  const parsed = QuestionReevaluateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid question re-evaluation payload.',
    });
    return;
  }

  const { brief, questionId, answerText } = parsed.data;
  const question = brief.prioritisedQuestions.find((q) => q.id === questionId);
  if (!question) {
    res.status(404).json({ error: 'Target clarification question not found.' });
    return;
  }

  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Gemini API key is not configured on the server. Please configure GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const contextCatalog = [
    'Requirements:',
    ...brief.confirmedRequirements.map((r) => `- ${r.id} (${r.reqCode || r.id}): ${r.title}`),
    ...brief.ambiguousRequirements.map(
      (a) => `- ${a.id} (${a.reqCode || a.id}, Ambiguous): ${a.title} — ${a.ambiguityReason}`
    ),
    'Scope Risks:',
    ...brief.scopeRisks.map((r) => `- ${r.id}: ${r.title} (${r.dimension}, ${r.severity})`),
    'Conflicts:',
    ...(brief.conflicts || []).map((c) => `- ${c.id}: ${c.title} (${c.resolutionStatus})`),
  ].join('\n');

  try {
    const response = await generateWithRetry(() =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: [
          `Question (${question.priority}, ${question.targetStakeholder}): ${question.question}`,
          `Context: ${question.context}`,
          `New Client Answer: ${answerText}`,
          contextCatalog,
        ].join('\n\n'),
        config: {
          systemInstruction:
            'You are CLARIVO Clarification Impact Analyzer. Map the client answer to exact relatedRequirementIds, add helpful clarification notes for matching ambiguities or risk mitigations, and identify any conflict IDs this answer resolves. Do not fabricate IDs outside the catalog.',
          responseMimeType: 'application/json',
          responseSchema: QUESTION_REEVAL_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      res.status(502).json({ error: 'Gemini returned an empty re-evaluation response.' });
      return;
    }

    const json = JSON.parse(rawText);
    res.json({ evaluation: json });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    res.status(500).json({ error: `Question re-evaluation failed: ${message}` });
  }
});

async function startServer() {
  const port = Number(process.env.PORT) || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`CLARIVO server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
