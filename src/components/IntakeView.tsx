import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  FileText,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import {
  fetchWithTimeout,
  formatClientFetchException,
  parseApiErrorResponse,
} from '../lib/apiError.ts';
import { extractSourceDocumentSections } from '../lib/evidence.ts';
import { getFirebaseAuthHeaders } from '../lib/firebase.ts';
import { SAMPLE_REQUESTS } from '../lib/sampleRequests.ts';
import type { SourceDocumentMeta } from '../types/clarivo.ts';

export interface PipelineProgressState {
  stage: number;
  total: number;
  label: string;
  failedStage?: string;
  partialProjectId?: string;
}

interface AttachedDocument extends SourceDocumentMeta {
  text: string;
}

interface IntakeViewProps {
  initialRawInput?: string;
  initialTitleHint?: string;
  initialClientHint?: string;
  initialDocuments?: SourceDocumentMeta[];
  isAnalyzing: boolean;
  pipelineState?: PipelineProgressState | null;
  errorMessage: string | null;
  onAnalyze: (payload: {
    rawInput: string;
    projectTitleHint?: string;
    clientNameHint?: string;
    documents?: SourceDocumentMeta[];
  }) => void;
  onRetryPartialStages?: () => void;
  onOpenPartialBrief?: (projectId: string) => void;
  onCancel: () => void;
}

const EXTRACTION_PILLARS = [
  {
    index: '01',
    title: 'Verbatim Evidence Grounding',
    detail: 'Every extracted requirement stays tagged to its exact source document and quote.',
  },
  {
    index: '02',
    title: 'Conflict & Dependency Intelligence',
    detail: 'Detects competing constraints and builds requirement dependency links automatically.',
  },
  {
    index: '03',
    title: 'Automated QA Test & Readiness Engine',
    detail: 'Drafts verifiable QA scenarios and computes live deterministic readiness telemetry.',
  },
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function buildInitialIntakeState(
  initialRaw: string,
  initialDocs: SourceDocumentMeta[] = []
): {
  pastedText: string;
  restoredDocs: AttachedDocument[];
  legacyDocsMeta: SourceDocumentMeta[];
} {
  const { pastedNotes, docSections } = extractSourceDocumentSections(initialRaw);
  if (docSections.length === 0) {
    return {
      pastedText: initialRaw,
      restoredDocs: [],
      legacyDocsMeta: initialDocs,
    };
  }

  const metaByName = new Map(
    initialDocs.map((d) => [d.name.toLowerCase(), d])
  );
  const restoredDocs: AttachedDocument[] = docSections.map((sec, idx) => {
    const existing = metaByName.get(sec.name.toLowerCase());
    const extMatch = /\.([a-z0-9]+)$/i.exec(sec.name);
    return {
      id: existing?.id || `doc-restored-${idx + 1}`,
      name: sec.name,
      format: existing?.format || (extMatch ? extMatch[1].toUpperCase() : 'TEXT'),
      charCount: existing?.charCount ?? sec.text.length,
      uploadedAt: existing?.uploadedAt || new Date().toISOString(),
      text: sec.text,
    };
  });

  const restoredNames = new Set(restoredDocs.map((d) => d.name.toLowerCase()));
  const legacyDocsMeta = initialDocs.filter(
    (d) => !restoredNames.has(d.name.toLowerCase())
  );

  return {
    pastedText: pastedNotes,
    restoredDocs,
    legacyDocsMeta,
  };
}

export function IntakeView({
  initialRawInput = '',
  initialTitleHint = '',
  initialClientHint = '',
  initialDocuments = [],
  isAnalyzing,
  pipelineState = null,
  errorMessage,
  onAnalyze,
  onRetryPartialStages,
  onOpenPartialBrief,
  onCancel,
}: IntakeViewProps) {
  const shouldReduceMotion = useReducedMotion();
  const initialState = buildInitialIntakeState(initialRawInput, initialDocuments);
  const [rawInput, setRawInput] = useState(initialState.pastedText);
  const [projectTitleHint, setProjectTitleHint] = useState(initialTitleHint);
  const [clientNameHint, setClientNameHint] = useState(initialClientHint);
  const [attachedDocs, setAttachedDocs] = useState<AttachedDocument[]>(
    initialState.restoredDocs
  );
  const [preservedDocsMeta, setPreservedDocsMeta] = useState<SourceDocumentMeta[]>(
    initialState.legacyDocsMeta
  );
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const next = buildInitialIntakeState(initialRawInput, initialDocuments);
    setRawInput(next.pastedText);
    setAttachedDocs(next.restoredDocs);
    setPreservedDocsMeta(next.legacyDocsMeta);
    setProjectTitleHint(initialTitleHint);
    setClientNameHint(initialClientHint);
  }, [initialRawInput, initialTitleHint, initialClientHint, initialDocuments]);

  const combinedInput = [
    rawInput.trim()
      ? attachedDocs.length > 0
        ? `=== SOURCE DOCUMENT: Pasted Notes ===\n${rawInput.trim()}`
        : rawInput.trim()
      : '',
    ...attachedDocs.map(
      (doc) => `=== SOURCE DOCUMENT: ${doc.name} ===\n${doc.text}`
    ),
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 49500);

  const wordCount = combinedInput ? combinedInput.split(/\s+/).length : 0;
  const charCount = combinedInput.length;
  const isReadyToAnalyze = combinedInput.trim().length >= 20;

  const handleLoadSample = (sampleId: string) => {
    const sample = SAMPLE_REQUESTS.find((s) => s.id === sampleId);
    if (!sample) return;
    setRawInput(sample.rawInput);
    setProjectTitleHint(sample.projectTitleHint);
    setClientNameHint(sample.clientNameHint);
    setAttachedDocs([]);
    setPreservedDocsMeta([]);
    setLocalError(null);
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).slice(0, Math.max(0, 5 - attachedDocs.length));
    if (files.length === 0) {
      setLocalError('Maximum 5 source documents can be attached per brief.');
      return;
    }

    setIsParsingFiles(true);
    setLocalError(null);
    try {
      const encoded = await Promise.all(
        files.map(async (f) => ({
          name: f.name,
          mimeType: f.type || 'application/octet-stream',
          base64: await fileToBase64(f),
        }))
      );
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetchWithTimeout(
        '/api/intake/parse-files',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ files: encoded }),
        },
        45_000
      );
      if (!res.ok) {
        const parsedErr = await parseApiErrorResponse(res, 'Document parsing');
        setLocalError(parsedErr.message);
        return;
      }
      const body = await res.json().catch(() => null);
      const parsed: AttachedDocument[] = Array.isArray(body?.documents)
        ? body.documents
        : [];
      setAttachedDocs((prev) => [...prev, ...parsed].slice(0, 5));
    } catch (err) {
      const parsedErr = formatClientFetchException(err, 'Document parsing');
      setLocalError(parsedErr.message);
    } finally {
      setIsParsingFiles(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isAnalyzing) return;
    if (combinedInput.trim().length < 20) {
      setLocalError(
        'Please paste or upload at least 20 characters of client correspondence or RFP scope.'
      );
      return;
    }
    setLocalError(null);
    const docsMeta: SourceDocumentMeta[] = [
      ...preservedDocsMeta,
      ...attachedDocs.map((d) => ({
        id: d.id,
        name: d.name,
        format: d.format,
        charCount: d.charCount,
        uploadedAt: d.uploadedAt,
      })),
    ];
    onAnalyze({
      rawInput: combinedInput,
      projectTitleHint: projectTitleHint.trim() || undefined,
      clientNameHint: clientNameHint.trim() || undefined,
      documents: docsMeta,
    });
  };

  const displayError = localError || errorMessage;

  const staggerItem = (delay: number) =>
    shouldReduceMotion
      ? {}
      : {
          initial: { opacity: 0, y: 12 },
          animate: { opacity: 1, y: 0 },
          transition: {
            duration: 0.36,
            delay,
            ease: [0.16, 1, 0.3, 1] as const,
          },
        };

  return (
    <div className="relative mx-auto max-w-6xl space-y-8 pb-6">
      <motion.div
        {...staggerItem(0)}
        className="flex flex-col gap-4 border-b border-white/[0.08] pb-6 lg:flex-row lg:items-end lg:justify-between"
      >
        <div className="max-w-2xl">
          <button
            type="button"
            onClick={onCancel}
            disabled={isAnalyzing}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8E9AB0] transition-colors hover:text-[#F1EEE7] disabled:opacity-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Dashboard
          </button>

          <p className="mt-4 font-mono text-[11px] font-medium tracking-[0.16em] text-[#6E91B8]">
            INTAKE PIPELINE · MULTI-DOCUMENT EXTRACTION
          </p>
          <h1 className="mt-1.5 font-display text-3xl font-semibold tracking-tight text-[#F1EEE7] sm:text-4xl">
            Requirement Intake
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#A3ACBD]">
            Paste raw client emails or upload .txt, .md, .eml, .pdf, and .docx specs.
            CLARIVO runs a multi-stage extraction pipeline keeping every requirement
            linked to its source document.
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs text-[#8E9AB0] lg:pb-1">
          <div className="rounded-lg border border-white/[0.08] bg-[#101A2B]/65 px-3.5 py-2">
            <span className="block font-mono text-[10px] tracking-wider text-[#6E91B8]">
              AUTOMATED PIPELINE
            </span>
            <span className="mt-0.5 block font-medium text-[#F1EEE7]">
              Extract · Conflicts · Graph · QA
            </span>
          </div>
        </div>
      </motion.div>

      <div className="grid grid-cols-1 gap-7 lg:grid-cols-12 lg:items-start">
        <motion.aside {...staggerItem(0.06)} className="space-y-7 lg:col-span-4">
          <section aria-label="Sample client briefs">
            <div className="flex items-baseline justify-between">
              <h2 className="font-display text-sm font-semibold text-[#F1EEE7]">
                Sample Client Briefs
              </h2>
              <span className="font-mono text-[11px] text-[#6E91B8]">3 presets</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#8E9AB0]">
              Load an authentic client thread to inspect how CLARIVO structures ambiguity.
            </p>

            <div className="mt-3.5 space-y-2.5">
              {SAMPLE_REQUESTS.map((sample, idx) => {
                const isSelected = rawInput.trim() === sample.rawInput.trim();
                return (
                  <button
                    key={sample.id}
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => handleLoadSample(sample.id)}
                    className={`group flex w-full items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition-all duration-200 active:scale-[0.99] disabled:opacity-50 ${
                      isSelected
                        ? 'border-[#FF7135]/50 bg-gradient-to-br from-[#151E31] via-[#111726] to-[#050605] shadow-[0_14px_30px_-20px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.08)]'
                        : 'border-white/[0.07] bg-[#0D111A]/85 hover:border-[#6E91B8]/40 hover:bg-[#111827]/90'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            isSelected ? 'text-[#FF7135]' : 'text-[#6E91B8]'
                          }`}
                        >
                          0{idx + 1}
                        </span>
                        <span className="truncate text-[11px] text-[#8E9AB0]">
                          {sample.clientNameHint}
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-medium text-[#F1EEE7]">
                        {sample.label}
                      </p>
                    </div>

                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        isSelected
                          ? 'border-[#FF7135]/60 bg-[#FF7135]/15 text-[#FF7135]'
                          : 'border-white/10 text-transparent group-hover:border-[#6E91B8]/40'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section
            aria-label="Analysis pipeline"
            className="border-t border-white/[0.07] pt-6"
          >
            <p className="font-mono text-[11px] tracking-[0.14em] text-[#9B91C8]">
              WHAT CLARIVO EXTRACTS
            </p>
            <div className="mt-4 space-y-4">
              {EXTRACTION_PILLARS.map((item) => (
                <div key={item.index} className="flex items-start gap-3">
                  <span className="mt-0.5 font-mono text-[11px] font-medium tabular-nums text-[#FF7135]">
                    {item.index}
                  </span>
                  <div>
                    <h3 className="text-xs font-semibold text-[#F1EEE7]">
                      {item.title}
                    </h3>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#8E9AB0]">
                      {item.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </motion.aside>

        <motion.div {...staggerItem(0.12)} className="lg:col-span-8">
          <div
            className="relative overflow-hidden rounded-2xl border border-white/[0.09] p-6 shadow-[0_28px_60px_-28px_rgba(0,0,0,0.95),inset_0_1px_0_rgba(255,255,255,0.08)] sm:p-7"
            style={{
              backgroundImage:
                'linear-gradient(165deg, rgba(16, 26, 43, 0.9) 0%, rgba(16, 18, 25, 0.96) 45%, rgba(11, 13, 18, 0.99) 100%)',
            }}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#FF7135]/35 to-transparent"
            />

            <form onSubmit={handleSubmit} className="relative space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-4">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#F1EEE7]">
                    Source Documents &amp; Correspondence
                  </h2>
                  <p className="mt-0.5 text-xs text-[#8E9AB0]">
                    Combine pasted emails with uploaded RFPs (.pdf, .docx, .eml, .txt, .md).
                  </p>
                </div>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    isReadyToAnalyze ? 'text-[#FF7135]' : 'text-[#6E91B8]'
                  }`}
                >
                  {isReadyToAnalyze
                    ? 'Ready for pipeline'
                    : `${Math.max(0, 20 - combinedInput.trim().length)} chars to minimum`}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="project-title-hint"
                    className="block text-xs font-medium text-[#B8C0CF]"
                  >
                    Project Title <span className="text-[#6E7787]">(optional)</span>
                  </label>
                  <input
                    id="project-title-hint"
                    type="text"
                    value={projectTitleHint}
                    onChange={(e) => setProjectTitleHint(e.target.value)}
                    disabled={isAnalyzing}
                    placeholder="Auto-detected if left blank"
                    className="mt-1.5 w-full rounded-lg surface-well px-3.5 py-2.5 text-sm text-[#F1EEE7] placeholder:text-[#9A9E96] transition-colors focus:border-[#FF7135] focus:outline-none disabled:opacity-60"
                  />
                </div>
                <div>
                  <label
                    htmlFor="client-name-hint"
                    className="block text-xs font-medium text-[#B8C0CF]"
                  >
                    Client or Stakeholder{' '}
                    <span className="text-[#6E7787]">(optional)</span>
                  </label>
                  <input
                    id="client-name-hint"
                    type="text"
                    value={clientNameHint}
                    onChange={(e) => setClientNameHint(e.target.value)}
                    disabled={isAnalyzing}
                    placeholder="Auto-detected if left blank"
                    className="mt-1.5 w-full rounded-lg surface-well px-3.5 py-2.5 text-sm text-[#F1EEE7] placeholder:text-[#9A9E96] transition-colors focus:border-[#FF7135] focus:outline-none disabled:opacity-60"
                  />
                </div>
              </div>

              {/* Multi-Format File Upload Strip */}
              <div className="rounded-xl border border-dashed border-white/15 bg-[#0B0E15]/85 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 text-xs text-[#B8C0CF]">
                    <Upload className="h-4 w-4 text-[#FF7135]" />
                    <span>
                      Upload RFP / Discovery Docs (.pdf, .docx, .eml, .txt, .md · max 5
                      files)
                    </span>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".txt,.md,.eml,.pdf,.docx"
                    onChange={(e) => handleFilesSelected(e.target.files)}
                    disabled={isAnalyzing || isParsingFiles || attachedDocs.length >= 5}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isAnalyzing || isParsingFiles || attachedDocs.length >= 5}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#141824] px-3 py-1.5 text-xs font-medium text-[#F1EEE7] hover:border-[#FF7135]/60 disabled:opacity-50"
                  >
                    {isParsingFiles ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF7135]" />
                        Parsing Docs...
                      </>
                    ) : (
                      'Attach Files'
                    )}
                  </button>
                </div>

                {(attachedDocs.length > 0 || preservedDocsMeta.length > 0) && (
                  <div className="mt-3 space-y-1.5">
                    {attachedDocs.map((doc) => (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#10141E] px-3 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-[#FF7135]" />
                          <span className="truncate font-medium text-[#F1EEE7]">
                            {doc.name}
                          </span>
                          <span className="font-mono text-[10px] text-[#8E9AB0]">
                            {doc.format} · {doc.charCount.toLocaleString()} chars
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setAttachedDocs((prev) =>
                              prev.filter((d) => d.id !== doc.id)
                            )
                          }
                          className="text-[#8E9AB0] hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                    {preservedDocsMeta.map((doc) => (
                      <div
                        key={doc.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#10141E] px-3 py-1.5 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-[#FF7135]" />
                          <span className="truncate font-medium text-[#F1EEE7]">
                            {doc.name}
                          </span>
                          <span className="font-mono text-[10px] text-[#8E9AB0]">
                            {doc.format} · {doc.charCount.toLocaleString()} chars (prior metadata)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setPreservedDocsMeta((prev) =>
                              prev.filter((d) => d.id !== doc.id)
                            )
                          }
                          className="text-[#8E9AB0] hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="raw-requirements-input"
                    className="block text-xs font-medium text-[#B8C0CF]"
                  >
                    Client Email or Discovery Notes
                  </label>
                  <span className="font-mono text-xs tabular-nums text-[#8E9AB0]">
                    {wordCount} words · {charCount.toLocaleString()} chars
                  </span>
                </div>
                <textarea
                  id="raw-requirements-input"
                  rows={11}
                  value={rawInput}
                  onChange={(e) => {
                    setRawInput(e.target.value);
                    if (localError) setLocalError(null);
                  }}
                  disabled={isAnalyzing}
                  placeholder="Paste the client's email thread, Slack dump, or supplement attached documents..."
                  className="mt-1.5 w-full rounded-xl surface-well p-4 text-sm leading-relaxed text-[#F1EEE7] placeholder:text-[#5F6673] transition-colors focus:border-[#FF7135] focus:outline-none disabled:opacity-60"
                />
              </div>

              {displayError && (
                <div
                  role="alert"
                  className="space-y-2 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-200"
                >
                  {pipelineState?.failedStage && (
                    <div className="pl-7 font-mono text-[11px] uppercase tracking-wider text-[#FF963D]">
                      Failed at Stage {pipelineState.stage}/{pipelineState.total} ·{' '}
                      {pipelineState.label}
                    </div>
                  )}
                  <div className="flex items-start gap-3">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
                    <span>{displayError}</span>
                  </div>
                  {pipelineState?.partialProjectId && (
                    <div className="flex flex-wrap items-center gap-2 pl-7 pt-1">
                      {onRetryPartialStages && (
                        <button
                          type="button"
                          onClick={onRetryPartialStages}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#FF7135] px-3 py-1 text-xs font-semibold text-[#080908]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Retry Remaining Stages
                        </button>
                      )}
                      {onOpenPartialBrief && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenPartialBrief(pipelineState.partialProjectId!)
                          }
                          className="rounded-lg border border-white/20 px-3 py-1 text-xs text-[#F7F5EE]"
                        >
                          Open Saved Brief Anyway
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {isAnalyzing && pipelineState && (
                <div className="rounded-xl border border-[#FF7135]/35 bg-[#0C121D] p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Loader2 className="h-4 w-4 animate-spin text-[#FF7135]" />
                      <span className="text-sm font-medium text-[#F1EEE7]">
                        Stage {pipelineState.stage}/{pipelineState.total}:{' '}
                        {pipelineState.label}
                      </span>
                    </div>
                    <span className="font-mono text-xs text-[#FF7135]">
                      {Math.round((pipelineState.stage / pipelineState.total) * 100)}%
                    </span>
                  </div>
                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#1D2433]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#B8985B] to-[#FF7135] transition-all duration-500"
                      style={{
                        width: `${Math.round((pipelineState.stage / pipelineState.total) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-col-reverse gap-3 border-t border-white/[0.06] pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-[#7E8799]">
                  Automated extraction, conflict scan, dependency map &amp; QA drafts.
                </p>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setRawInput('');
                      setProjectTitleHint('');
                      setClientNameHint('');
                      setAttachedDocs([]);
                      setPreservedDocsMeta([]);
                      setLocalError(null);
                    }}
                    disabled={
                      isAnalyzing ||
                      (!rawInput &&
                        attachedDocs.length === 0 &&
                        preservedDocsMeta.length === 0)
                    }
                    className="rounded-lg border border-white/10 bg-[#050605] px-4 py-2.5 text-xs font-medium text-[#9A9E96] transition-colors hover:border-white/20 hover:text-[#F1EEE7] disabled:opacity-40 whitespace-nowrap"
                  >
                    Clear
                  </button>
                  <button
                    type="submit"
                    disabled={isAnalyzing || !isReadyToAnalyze}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-5 py-2.5 text-sm font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_10px_24px_-8px_rgba(214,184,124,0.45)] transition-all hover:brightness-105 active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isAnalyzing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Running Pipeline...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        Analyze Requirements
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
