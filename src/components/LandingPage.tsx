import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowRight,
  Check,
  Cloud,
  Compass,
  FileCheck2,
  FileDown,
  Gauge,
  HardDrive,
  Layers,
  Menu,
  MessageSquare,
  PencilLine,
  Radar,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { LANDING_DEMO_PROJECT } from '../lib/landingDemoData.ts';
import { computeLiveReadiness } from '../lib/readiness.ts';
import { SpatialCard } from './SpatialCard.tsx';
import { HeroProductPreview } from './landing/HeroProductPreview.tsx';
import { InteractiveDemoSection } from './landing/InteractiveDemoSection.tsx';

const LazyReadinessOrb3D = lazy(() =>
  import('./ReadinessOrb3D.tsx').then((m) => ({ default: m.ReadinessOrb3D }))
);

const LazyRiskRadar3D = lazy(() =>
  import('./RiskRadar3D.tsx').then((m) => ({ default: m.RiskRadar3D }))
);

const LazyClarivoCore3D = lazy(() =>
  import('./landing/ClarivoCore3D.tsx').then((m) => ({ default: m.ClarivoCore3D }))
);

interface LandingPageProps {
  user: User | null;
  projectCount: number;
  authError?: string | null;
  onDismissAuthError?: () => void;
  onAnalyzeProject: () => void;
  onOpenWorkspace: () => void;
  onSignIn: () => Promise<void>;
}

type InfoModalType = 'privacy' | 'terms' | 'contact' | null;
type EvidencePreviewCategory = 'confirmed' | 'ambiguous' | 'missing';

function ViewportLazy3D({
  children,
  fallback,
  className = '',
}: {
  children: ReactNode;
  fallback: ReactNode;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [shouldRender, setShouldRender] = useState(false);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setShouldRender(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldRender(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={hostRef} className={className}>
      {shouldRender ? <Suspense fallback={fallback}>{children}</Suspense> : fallback}
    </div>
  );
}

const PROBLEM_ITEMS = [
  {
    index: '01',
    title: 'Requirements hidden across emails and meeting notes.',
    detail:
      'Critical expectations arrive buried inside informal threads, call summaries, and forwarded PDFs with no single source of truth.',
  },
  {
    index: '02',
    title: 'Unclear assumptions turning into scope creep.',
    detail:
      'Unquantified phrases like "real-time", "enterprise-ready", or "seamless" hide architecture work until sprints are already underway.',
  },
  {
    index: '03',
    title: 'Teams starting development before critical questions are answered.',
    detail:
      'Engineers build around missing API specs, compliance gaps, and edge cases that should have been resolved prior to estimation.',
  },
];

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'Capture',
    kicker: 'Unstructured Input',
    description: 'Paste client emails, RFPs or discovery notes.',
    artifactLabel: 'Client Email Thread · Raw Context',
    artifactLines: [
      'From: Elena Vance, VP Operations',
      '"We need role-based logins for CFOs and finance analysts, a dashboard showing balances across accounts, and two-step wire or ACH approvals."',
      '"IT lead hasn\'t sent over the NetSuite API docs yet — hoping to demo to our board in about 6 weeks."',
    ],
  },
  {
    step: '02',
    title: 'Analyze',
    kicker: 'Structured Synthesis',
    description:
      'AI identifies requirements, ambiguity, missing information and risks.',
    artifactLabel: 'Structured Schema · Gemini Diagnostics',
    artifactLines: [
      '04 Confirmed Requirements · 02 Ambiguous Phrases Flagged',
      '03 Missing Specs · Compliance, Idempotency & ERP Schema',
      'Readiness Baseline: 62 / 100 · Timeline Pressure Risk: 82 / 100',
    ],
  },
  {
    step: '03',
    title: 'Validate',
    kicker: 'Evidence Grounding',
    description:
      'Review source-backed evidence and approve or reject extracted items.',
    artifactLabel: 'Verbatim Quote Verification · Inline Review',
    artifactLines: [
      'Verified Quote: "submit wire or ACH payouts with a two-step approval flow"',
      'Ambiguity Baseline: Define <= 60s refresh SLA for real-time balance claim',
      'P0 Question Logged · IT confirmed Treasury API sandbox handoff Tuesday',
    ],
  },
  {
    step: '04',
    title: 'Deliver',
    kicker: 'Actionable Brief',
    description:
      'Export an actionable project brief with readiness insights.',
    artifactLabel: 'Client-Ready Artifact · Markdown & PDF',
    artifactLines: [
      'Executive Brief, Objectives, In-Scope & Phase-2 Exclusions',
      'Live Readiness Index updated to 84 / 100 (+22 resolved)',
      'Exported to client PDF brief & tracked phase deliverables checklist',
    ],
  },
];

const FEATURE_GRID_ITEMS = [
  {
    icon: FileCheck2,
    title: 'Evidence Verification',
    description:
      'Every extracted requirement and scope risk is anchored to verbatim quotes verified against the original client text.',
  },
  {
    icon: Gauge,
    title: 'Live Readiness Scoring',
    description:
      'Track a calibrated 0–100 readiness index across clarity, completeness, feasibility, and alignment as gaps close.',
  },
  {
    icon: Radar,
    title: 'Scope Risk Intelligence',
    description:
      'Inspect six exposure dimensions in an interactive 3D risk radar alongside actionable mitigation plans.',
  },
  {
    icon: PencilLine,
    title: 'Editable AI Analysis',
    description:
      'Refine project objectives, rewrite requirements, adjust priorities, or approve and reject AI findings inline.',
  },
  {
    icon: MessageSquare,
    title: 'Client Clarification Tracking',
    description:
      'Organize P0, P1, and P2 discovery questions by stakeholder and log client responses directly into the brief.',
  },
  {
    icon: FileDown,
    title: 'Professional PDF Export',
    description:
      'Generate structured, client-ready PDF briefs and clean Markdown summaries directly from your latest edits.',
  },
  {
    icon: HardDrive,
    title: 'Zero-login Local Workspace',
    description:
      'Start analyzing immediately with automatic browser storage—save, reopen, and edit briefs without an account wall.',
  },
  {
    icon: Cloud,
    title: 'Optional Cloud Synchronization',
    description:
      'Sign in with Google whenever you need multi-device project synchronization backed by Cloud Firestore.',
  },
];

export function LandingPage({
  user,
  projectCount,
  authError,
  onDismissAuthError,
  onAnalyzeProject,
  onOpenWorkspace,
  onSignIn,
}: LandingPageProps) {
  const shouldReduceMotion = useReducedMotion();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [infoModal, setInfoModal] = useState<InfoModalType>(null);

  // Interactive states inside Product Showcase & Workflow sections
  const [activeWorkflowStep, setActiveWorkflowStep] = useState(0);
  const [simulateResolved, setSimulateResolved] = useState(false);
  const [selectedRiskAxis, setSelectedRiskAxis] = useState(3);
  const [evidenceCategory, setEvidenceCategory] =
    useState<EvidencePreviewCategory>('confirmed');
  const [resolvedQuestionIds, setResolvedQuestionIds] = useState<Record<string, boolean>>({
    'demo-q-1': true,
  });

  const demoBrief = LANDING_DEMO_PROJECT.brief;

  const showcaseReadiness = useMemo(() => {
    if (!simulateResolved) {
      return computeLiveReadiness(demoBrief);
    }
    const simulatedBrief = {
      ...demoBrief,
      confirmedRequirements: demoBrief.confirmedRequirements.map((r) => ({
        ...r,
        status: 'approved' as const,
      })),
      ambiguousRequirements: demoBrief.ambiguousRequirements.map((a) => ({
        ...a,
        status: 'approved' as const,
      })),
      prioritisedQuestions: demoBrief.prioritisedQuestions.map((q) => ({
        ...q,
        status: 'approved' as const,
        answerNotes: q.answerNotes || 'Confirmed during stakeholder alignment call.',
      })),
      scopeRisks: demoBrief.scopeRisks.map((r) => ({
        ...r,
        status: 'approved' as const,
      })),
    };
    return computeLiveReadiness(simulatedBrief);
  }, [demoBrief, simulateResolved]);

  const scrollToSection = (sectionId: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(sectionId);
    if (!el) return;
    el.scrollIntoView({
      behavior: shouldReduceMotion ? 'auto' : 'smooth',
      block: 'start',
    });
  };

  useEffect(() => {
    if (!infoModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInfoModal(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [infoModal]);

  const revealProps = (delay = 0) =>
    shouldReduceMotion
      ? {
          initial: { opacity: 1, y: 0 },
          whileInView: { opacity: 1, y: 0 },
          viewport: { once: true },
        }
      : {
          initial: { opacity: 0, y: 16 },
          whileInView: { opacity: 1, y: 0 },
          viewport: { once: true, margin: '-70px' },
          transition: { duration: 0.42, delay, ease: [0.16, 1, 0.3, 1] as const },
        };

  const activeDim = demoBrief.riskRadar[selectedRiskAxis] ?? demoBrief.riskRadar[0];

  const readinessBreakdownRows = [
    { label: 'Clarity', value: showcaseReadiness.breakdown.clarity },
    { label: 'Completeness', value: showcaseReadiness.breakdown.completeness },
    { label: 'Feasibility', value: showcaseReadiness.breakdown.feasibility },
    { label: 'Alignment', value: showcaseReadiness.breakdown.alignment },
  ];

  return (
    <div className="relative min-h-screen overflow-x-clip bg-spatial-canvas text-[#F7F5EE]">
      {/* Architectural perspective grid vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[520px] bg-spatial-grid"
      />

      {/* Top Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#080908]/95">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-4 sm:px-8">
          {/* Brand */}
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: shouldReduceMotion ? 'auto' : 'smooth' })}
            className="flex items-center gap-2.5 text-left focus:outline-none whitespace-nowrap shrink-0"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <rect
                x="2"
                y="2"
                width="20"
                height="20"
                rx="4"
                stroke="#FF7135"
                strokeWidth="1.75"
              />
              <path
                d="M15.5 8.5A5 5 0 1 0 15.5 15.5"
                stroke="#F7F5EE"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
              <circle cx="15.5" cy="12" r="1.5" fill="#FF7135" />
            </svg>
            <span className="font-display text-lg font-semibold tracking-[0.06em] text-[#F7F5EE]">
              CLARIVO
            </span>
          </button>

          {/* Center Navigation Links */}
          <nav
            aria-label="Primary landing navigation"
            className="hidden items-center gap-7 text-sm font-medium text-[#9A9E96] md:flex"
          >
            <button
              type="button"
              onClick={() => scrollToSection('product')}
              className="transition-colors hover:text-[#F7F5EE] whitespace-nowrap shrink-0"
            >
              Product
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('how-it-works')}
              className="transition-colors hover:text-[#F7F5EE] whitespace-nowrap shrink-0"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('features')}
              className="transition-colors hover:text-[#F7F5EE] whitespace-nowrap shrink-0"
            >
              Features
            </button>
          </nav>

          {/* Right Actions */}
          <div className="hidden items-center gap-3 md:flex shrink-0">
            {user ? (
              <button
                type="button"
                onClick={onOpenWorkspace}
                className="rounded-lg px-3 py-2 text-xs font-medium text-[#F7F5EE] transition-colors hover:text-[#FF7135] whitespace-nowrap shrink-0"
              >
                Workspace ({projectCount})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  void onSignIn();
                }}
                className="rounded-lg px-3 py-2 text-xs font-medium text-[#F7F5EE] transition-colors hover:text-[#F7F5EE] whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}

            <button
              type="button"
              onClick={onOpenWorkspace}
              className="rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-4 py-2 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_8px_20px_-6px_rgba(214,184,124,0.45)] transition-all hover:brightness-105 active:scale-[0.985] whitespace-nowrap shrink-0"
            >
              Get Started
            </button>
          </div>

          {/* Mobile Menu Trigger */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            className="rounded-lg p-2 text-[#9A9E96] hover:bg-[#050605] hover:text-[#F7F5EE] md:hidden"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-white/[0.06] bg-[#0B0C10] px-4 py-4 md:hidden">
            <div className="flex flex-col space-y-2 text-sm">
              <button
                type="button"
                onClick={() => scrollToSection('product')}
                className="rounded-lg px-3 py-2 text-left text-[#F7F5EE] hover:bg-[#050605]"
              >
                Product
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('how-it-works')}
                className="rounded-lg px-3 py-2 text-left text-[#F7F5EE] hover:bg-[#050605]"
              >
                How It Works
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('features')}
                className="rounded-lg px-3 py-2 text-left text-[#F7F5EE] hover:bg-[#050605]"
              >
                Features
              </button>
              <div className="flex items-center gap-2 pt-2">
                {!user && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      void onSignIn();
                    }}
                    className="flex-1 rounded-lg border border-white/10 bg-[#12141A] px-3 py-2.5 text-xs font-medium text-[#F7F5EE]"
                  >
                    Sign In
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenWorkspace();
                  }}
                  className="flex-1 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-3 py-2.5 text-xs font-semibold text-[#080908]"
                >
                  Get Started
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      <main className="relative z-10">
        {authError && (
          <div className="mx-auto max-w-6xl px-4 pt-4 sm:px-8">
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-lg border border-[#F15A24]/45 bg-[#171914] px-4 py-3 text-xs leading-relaxed text-[#F4F1E8]"
            >
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#FF7135]" />
                <span>{authError}</span>
              </div>
              {onDismissAuthError && (
                <button
                  type="button"
                  onClick={onDismissAuthError}
                  aria-label="Dismiss authentication message"
                  className="rounded p-1 text-[#A5A69B] transition-colors hover:bg-[#20231B] hover:text-[#F4F1E8]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}
        {/* SECTION 3: HERO — IMMERSIVE 3D / OBSIDIAN / CITRUS */}
        <section className="relative mx-auto max-w-6xl px-4 pb-20 pt-14 sm:px-8 sm:pt-20 lg:pb-28">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-12 lg:items-center">
            {/* Left Typography & CTAs */}
            <div className="lg:col-span-6 text-left">
              <motion.p
                initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className="font-mono text-xs font-semibold tracking-[0.2em] text-[#FF7135]"
              >
                INTELLIGENCE SYSTEM / 001
              </motion.p>

              <motion.h1
                initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
                className="mt-4 font-display font-bold tracking-tight text-[#F7F5EE]"
                style={{ fontSize: 'clamp(2.6rem, 5vw, 4.2rem)', lineHeight: 1.05 }}
              >
                Complexity is inevitable.{' '}
                <span className="bg-gradient-to-r from-[#FF7135] via-[#FF963D] to-[#B9F451] bg-clip-text text-transparent">
                  Confusion isn&apos;t.
                </span>
              </motion.h1>

              <motion.p
                initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
                className="mt-6 text-base leading-relaxed text-[#9A9E96] sm:text-lg"
              >
                Transform unstructured client requirements into structured, evidence-backed project intelligence.
              </motion.p>

              <motion.div
                initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
                className="mt-8 flex flex-wrap items-center gap-4"
              >
                <button
                  type="button"
                  onClick={onAnalyzeProject}
                  className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#F15A24] px-6 py-3.5 text-sm font-semibold text-[#050605] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_12px_30px_-8px_rgba(241,90,36,0.5)] transition-all hover:brightness-105 active:scale-[0.985] whitespace-nowrap shrink-0"
                >
                  <Sparkles className="h-4 w-4" />
                  START ANALYSIS
                </button>

                <button
                  type="button"
                  onClick={() => scrollToSection('product')}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#292B24] bg-[#171914] px-6 py-3.5 text-sm font-medium text-[#F7F5EE] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-all hover:border-[#FF7135]/50 hover:text-[#F7F5EE] active:scale-[0.985] whitespace-nowrap shrink-0"
                >
                  EXPLORE THE PLATFORM
                  <ArrowRight className="h-4 w-4 text-[#B9F451]" />
                </button>
              </motion.div>
            </div>

            {/* Right: Immersive 3D CLARIVO CORE */}
            <motion.div
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.5, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="lg:col-span-6 relative flex items-center justify-center"
            >
              <div className="absolute -inset-4 rounded-3xl bg-gradient-to-r from-[#F15A24]/10 via-[#FF963D]/5 to-[#B9F451]/10 blur-2xl pointer-events-none" />
              <div className="surface-tactile relative w-full overflow-hidden rounded-2xl p-4 sm:p-6">
                <div className="flex items-center justify-between border-b border-[#292B24] pb-3 mb-4">
                  <span className="font-mono text-xs text-[#FF7135]">CLARIVO CORE // INSTANCE 01</span>
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#B9F451]">
                    <span className="h-2 w-2 rounded-full bg-[#B9F451] animate-pulse" />
                    KINETIC SYNTHESIS ACTIVE
                  </span>
                </div>
                <ViewportLazy3D
                  className="w-full h-[420px]"
                  fallback={
                    <div className="surface-well flex h-[420px] w-full items-center justify-center rounded-xl text-xs text-[#9A9E96]">
                      Loading CLARIVO CORE 3D Sculpture...
                    </div>
                  }
                >
                  <LazyClarivoCore3D />
                </ViewportLazy3D>
              </div>
            </motion.div>
          </div>
        </section>

        {/* SECTION 4: PROBLEM & SOLUTION */}
        <section className="border-t border-white/[0.06] bg-[#0B0C10]/60 py-20 lg:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-8">
            <motion.div {...revealProps(0)} className="max-w-2xl">
              <p className="text-xs font-medium text-[#FF7135]">The Scoping Gap</p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#F7F5EE] sm:text-4xl [text-wrap:balance]">
                Ambiguity is expensive.
              </h2>
            </motion.div>

            <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
              {PROBLEM_ITEMS.map((item, idx) => (
                <motion.div key={item.index} {...revealProps(0.06 * idx)}>
                  <SpatialCard tiltIntensity="subtle" className="h-full p-6">
                    <span className="font-mono text-xs text-[#FF7135]">
                      {item.index}.
                    </span>
                    <h3 className="mt-3 font-display text-base font-semibold leading-snug text-[#F7F5EE]">
                      {item.title}
                    </h3>
                    <p className="mt-2.5 text-sm leading-relaxed text-[#9A9E96]">
                      {item.detail}
                    </p>
                  </SpatialCard>
                </motion.div>
              ))}
            </div>

            <motion.div
              {...revealProps(0.18)}
              className="mt-8 flex flex-col items-start justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#050605] px-6 py-5 sm:flex-row sm:items-center"
            >
              <p className="font-display text-base font-medium text-[#F7F5EE] sm:text-lg">
                CLARIVO turns fragmented information into structured project intelligence.
              </p>
              <button
                type="button"
                onClick={() => scrollToSection('demo')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FF7135] transition-colors hover:text-[#E5C98E] whitespace-nowrap shrink-0"
              >
                See Interactive Demo
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          </div>
        </section>

        {/* SECTION 5 (3rd Section): HOW IT WORKS — Editorial Midnight & Indigo Depth */}
        <section
          id="how-it-works"
          className="relative scroll-mt-16 overflow-hidden py-24 lg:py-28"
          style={{
            backgroundImage:
              'linear-gradient(180deg, #080908 0%, #0D1524 18%, #101A2B 52%, #0C121E 86%, #080908 100%)',
          }}
        >
          {/* Controlled ambient radial lighting behind content */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage: [
                'radial-gradient(ellipse 64% 52% at 74% 46%, rgba(52, 58, 104, 0.28), transparent 72%)',
                'radial-gradient(ellipse 46% 42% at 18% 72%, rgba(214, 184, 124, 0.08), transparent 72%)',
                'radial-gradient(ellipse 44% 38% at 86% 18%, rgba(110, 145, 184, 0.09), transparent 70%)',
              ].join(', '),
            }}
          />

          {/* Top & bottom gradient hairline seams */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[#6E91B8]/25 to-transparent"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-[#343A68]/30 to-transparent"
          />

          <div className="relative z-10 mx-auto max-w-6xl px-4 sm:px-8">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start lg:gap-12">
              {/* Left Editorial Narrative & Live Stage Preview */}
              <motion.div
                {...revealProps(0)}
                className="lg:sticky lg:top-24 lg:col-span-5"
              >
                <p className="font-mono text-[11px] font-medium tracking-[0.16em] text-[#6E91B8]">
                  WORKFLOW ARCHITECTURE
                </p>
                <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight text-[#F1EEE7] sm:text-4xl [text-wrap:balance]">
                  Four steps from raw thread to verified brief.
                </h2>
                <p className="mt-4 text-sm leading-relaxed text-[#A3ACBD] sm:text-base">
                  Every stage turns informal client signals into auditable engineering
                  clarity—without losing traceability to the original request.
                </p>

                {/* Active Stage Output Preview */}
                <div className="mt-8 overflow-hidden rounded-2xl border border-white/[0.09] bg-[#0B101B]/90 p-5 shadow-[0_24px_48px_-24px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.06)]">
                  <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
                    <span className="font-mono text-[11px] text-[#FF7135]">
                      Step {HOW_IT_WORKS_STEPS[activeWorkflowStep].step} ·{' '}
                      {HOW_IT_WORKS_STEPS[activeWorkflowStep].title}
                    </span>
                    <span className="text-[11px] text-[#9B91C8]">
                      {HOW_IT_WORKS_STEPS[activeWorkflowStep].kicker}
                    </span>
                  </div>

                  <AnimatePresence mode="wait">
                    <motion.div
                      key={HOW_IT_WORKS_STEPS[activeWorkflowStep].step}
                      initial={
                        shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 8 }
                      }
                      animate={{ opacity: 1, y: 0 }}
                      exit={
                        shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }
                      }
                      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                      className="mt-4 space-y-2.5"
                    >
                      <p className="font-mono text-[11px] text-[#6E91B8]">
                        {HOW_IT_WORKS_STEPS[activeWorkflowStep].artifactLabel}
                      </p>
                      <div className="space-y-2">
                        {HOW_IT_WORKS_STEPS[activeWorkflowStep].artifactLines.map(
                          (line, idx) => (
                            <p
                              key={idx}
                              className="rounded-lg border border-white/[0.05] bg-[#090C14]/90 px-3 py-2 text-xs leading-relaxed text-[#D8D5CD]"
                            >
                              {line}
                            </p>
                          )
                        )}
                      </div>
                    </motion.div>
                  </AnimatePresence>
                </div>
              </motion.div>

              {/* Right Staggered Connected Step Ledger */}
              <div className="relative lg:col-span-7">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-8 left-[23px] top-8 hidden w-px bg-gradient-to-b from-[#6E91B8]/40 via-[#FF7135]/45 to-[#343A68]/35 sm:block"
                />

                <div className="space-y-4">
                  {HOW_IT_WORKS_STEPS.map((item, idx) => {
                    const isActive = idx === activeWorkflowStep;
                    return (
                      <motion.div
                        key={item.step}
                        {...revealProps(0.06 * idx)}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveWorkflowStep(idx)}
                          onMouseEnter={() => setActiveWorkflowStep(idx)}
                          className={`group relative flex w-full items-start gap-5 rounded-2xl border p-5 text-left transition-all duration-200 sm:p-6 ${
                            isActive
                              ? 'border-[#FF7135]/40 bg-gradient-to-br from-[#131C30] via-[#101828] to-[#0D111A] shadow-[0_20px_44px_-24px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.08)]'
                              : 'border-white/[0.07] bg-[#0B0F19]/80 hover:border-[#6E91B8]/35 hover:bg-[#101828]/85'
                          }`}
                        >
                          {/* Step Index Node */}
                          <div
                            className={`relative z-10 flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border font-mono text-sm font-semibold tabular-nums transition-colors ${
                              isActive
                                ? 'border-[#FF7135]/60 bg-[#161F33] text-[#FF7135]'
                                : 'border-white/10 bg-[#0D111A] text-[#6E91B8] group-hover:text-[#F1EEE7]'
                            }`}
                          >
                            {item.step}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-[#6E91B8]">
                                {item.kicker}
                              </span>
                              <span className="font-mono text-[11px] text-[#7D8799]">
                                Step {idx + 1} of 4
                              </span>
                            </div>

                            <h3 className="mt-1.5 font-display text-lg font-semibold text-[#F1EEE7] sm:text-xl">
                              {item.step} — {item.title}
                            </h3>

                            <p className="mt-1.5 text-sm leading-relaxed text-[#A3ACBD]">
                              {item.description}
                            </p>
                          </div>
                        </button>
                      </motion.div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 6: PRODUCT SHOWCASE */}
        <section
          id="product"
          className="scroll-mt-16 border-t border-white/[0.05] bg-[#0B0C10]/60 py-20 lg:py-24"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-8">
            <motion.div {...revealProps(0)} className="max-w-2xl">
              <p className="text-xs font-medium text-[#FF7135]">Product Architecture</p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#F7F5EE] sm:text-4xl [text-wrap:balance]">
                Every scoping decision backed by live diagnostics.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[#9A9E96] sm:text-base">
                Inspect readiness in 3D, isolate scope risk across six dimensions, and trace
                extracted specifications directly to the original client quote.
              </p>
            </motion.div>

            <div className="mt-12 grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* A. Project Readiness (reusing ReadinessOrb3D) */}
              <motion.div {...revealProps(0.05)} className="lg:col-span-6">
                <SpatialCard tiltIntensity="none" className="h-full p-6">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <span className="font-mono text-[11px] text-[#FF7135]">
                        A. Project Readiness
                      </span>
                      <h3 className="mt-1 font-display text-lg font-semibold text-[#F7F5EE]">
                        3D Readiness Index &amp; Breakdown
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSimulateResolved((prev) => !prev)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-all active:scale-[0.98] whitespace-nowrap shrink-0 ${
                        simulateResolved
                          ? 'border-[#FF7135]/60 bg-[#FF7135]/15 text-[#E5C98E]'
                          : 'border-white/10 bg-[#12141A] text-[#F7F5EE] hover:border-white/20'
                      }`}
                    >
                      {simulateResolved ? 'Showing Resolved Score' : 'Simulate Resolution'}
                    </button>
                  </div>

                  <div className="mt-6 flex flex-col items-center gap-6 sm:flex-row">
                    <div className="flex flex-col items-center shrink-0">
                      <ViewportLazy3D
                        className="h-[184px] w-[184px]"
                        fallback={
                          <div className="surface-well flex h-[184px] w-[184px] items-center justify-center rounded-full">
                            <span className="font-mono text-2xl font-semibold tabular-nums text-[#FF7135]">
                              {showcaseReadiness.adjustedScore}
                            </span>
                          </div>
                        }
                      >
                        <LazyReadinessOrb3D
                          score={showcaseReadiness.adjustedScore}
                          delta={showcaseReadiness.delta}
                        />
                      </ViewportLazy3D>
                      <span className="mt-1 text-[11px] text-[#7B8290]">
                        Drag orb to inspect
                      </span>
                    </div>

                    <div className="w-full flex-1 space-y-3">
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="text-[#9A9E96]">Verdict</span>
                        <span className="font-medium text-[#FF7135]">
                          {showcaseReadiness.verdict}
                        </span>
                      </div>

                      {readinessBreakdownRows.map((row) => (
                        <div key={row.label}>
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-[#9A9E96]">{row.label}</span>
                            <span className="font-mono font-medium tabular-nums text-[#F7F5EE]">
                              {row.value}/100
                            </span>
                          </div>
                          <div className="surface-well mt-1.5 h-1.5 w-full overflow-hidden rounded-full">
                            <motion.div
                              className="h-full rounded-full bg-gradient-to-r from-[#B8985B] to-[#FF7135]"
                              animate={{ width: `${row.value}%` }}
                              transition={{
                                duration: shouldReduceMotion ? 0 : 0.45,
                                ease: [0.16, 1, 0.3, 1],
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </SpatialCard>
              </motion.div>

              {/* B. Scope Risk Radar (reusing RiskRadar3D) */}
              <motion.div {...revealProps(0.1)} className="lg:col-span-6">
                <SpatialCard tiltIntensity="none" className="h-full p-6">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="font-mono text-[11px] text-[#FF7135]">
                        B. Scope Risk Radar
                      </span>
                      <h3 className="mt-1 font-display text-lg font-semibold text-[#F7F5EE]">
                        Interactive 6-Axis 3D Risk Surface
                      </h3>
                    </div>
                    <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums text-[#E07A5F] shrink-0">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {activeDim.score}/100
                    </span>
                  </div>

                  <div className="mt-4">
                    <ViewportLazy3D
                      className="h-[280px] w-full"
                      fallback={
                        <div className="surface-well flex h-[280px] w-full items-center justify-center rounded-xl text-xs text-[#7B8290]">
                          Loading 3D Scope Risk Radar...
                        </div>
                      }
                    >
                      <LazyRiskRadar3D
                        dimensions={demoBrief.riskRadar}
                        selectedAxisIndex={selectedRiskAxis}
                        onSelectAxis={setSelectedRiskAxis}
                      />
                    </ViewportLazy3D>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                    {demoBrief.riskRadar.map((dim, idx) => {
                      const active = idx === selectedRiskAxis;
                      return (
                        <button
                          key={dim.axis}
                          type="button"
                          onClick={() => setSelectedRiskAxis(idx)}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition-colors ${
                            active
                              ? 'border-[#FF7135]/60 bg-[#1B1E26] text-[#F7F5EE]'
                              : 'border-white/5 bg-[#0D0F14] text-[#9A9E96] hover:border-white/15'
                          }`}
                        >
                          <span className="truncate">{dim.axis}</span>
                          <span className="font-mono font-semibold tabular-nums text-[#FF7135]">
                            {dim.score}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </SpatialCard>
              </motion.div>

              {/* C. Evidence-backed Requirements */}
              <motion.div {...revealProps(0.12)} className="lg:col-span-6">
                <SpatialCard tiltIntensity="subtle" className="h-full p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="font-mono text-[11px] text-[#FF7135]">
                        C. Evidence-backed Requirements
                      </span>
                      <h3 className="mt-1 font-display text-lg font-semibold text-[#F7F5EE]">
                        Source-Grounded Specifications
                      </h3>
                    </div>

                    <div className="surface-well flex items-center gap-1 rounded-lg p-1">
                      {(
                        [
                          { id: 'confirmed', label: 'Confirmed' },
                          { id: 'ambiguous', label: 'Ambiguous' },
                          { id: 'missing', label: 'Missing' },
                        ] as { id: EvidencePreviewCategory; label: string }[]
                      ).map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setEvidenceCategory(cat.id)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                            evidenceCategory === cat.id
                              ? 'bg-[#1D212A] text-[#F7F5EE]'
                              : 'text-[#9A9E96] hover:text-[#F7F5EE]'
                          }`}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mt-5 space-y-3">
                    {evidenceCategory === 'confirmed' && (
                      <>
                        {demoBrief.confirmedRequirements.slice(0, 2).map((req) => (
                          <div
                            key={req.id}
                            className="rounded-xl border border-white/[0.06] bg-[#0E1015] p-3.5"
                          >
                            <div className="flex items-center justify-between text-[11px] text-[#9A9E96]">
                              <span>
                                {req.priority} · {req.category}
                              </span>
                              <span className="text-emerald-400">Verified Quote</span>
                            </div>
                            <p className="mt-1 text-sm font-medium text-[#F7F5EE]">
                              {req.title}
                            </p>
                            <p className="mt-1.5 text-xs text-[#9A9E96]">
                              Source excerpt:{' '}
                              <mark className="rounded bg-[#FF7135]/25 px-1 py-0.5 text-[#F7F5EE]">
                                &ldquo;{req.evidenceQuote}&rdquo;
                              </mark>
                            </p>
                          </div>
                        ))}
                      </>
                    )}

                    {evidenceCategory === 'ambiguous' &&
                      demoBrief.ambiguousRequirements.map((amb) => (
                        <div
                          key={amb.id}
                          className="rounded-xl border border-white/[0.06] bg-[#0E1015] p-3.5"
                        >
                          <p className="text-[11px] font-medium text-[#FF963D]">
                            Ambiguity Flagged
                          </p>
                          <p className="mt-1 text-sm font-medium text-[#F7F5EE]">
                            {amb.title}
                          </p>
                          <p className="mt-1 text-xs text-[#9A9E96]">
                            {amb.ambiguityReason}
                          </p>
                          <p className="mt-1.5 text-xs text-[#9A9E96]">
                            Source quote:{' '}
                            <mark className="rounded bg-[#FF7135]/25 px-1 py-0.5 text-[#F7F5EE]">
                              &ldquo;{amb.evidenceQuote}&rdquo;
                            </mark>
                          </p>
                        </div>
                      ))}

                    {evidenceCategory === 'missing' &&
                      demoBrief.missingRequirements.slice(0, 2).map((miss) => (
                        <div
                          key={miss.id}
                          className="rounded-xl border border-white/[0.06] bg-[#0E1015] p-3.5"
                        >
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-[#E07A5F]">
                              {miss.impact} Impact Gap
                            </span>
                            <span className="text-[#9A9E96]">{miss.category}</span>
                          </div>
                          <p className="mt-1 text-sm font-medium text-[#F7F5EE]">
                            {miss.title}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-[#9A9E96]">
                            {miss.description}
                          </p>
                        </div>
                      ))}
                  </div>
                </SpatialCard>
              </motion.div>

              {/* D. Client Questions */}
              <motion.div {...revealProps(0.16)} className="lg:col-span-6">
                <SpatialCard tiltIntensity="subtle" className="h-full p-6">
                  <div>
                    <span className="font-mono text-[11px] text-[#FF7135]">
                      D. Client Questions
                    </span>
                    <h3 className="mt-1 font-display text-lg font-semibold text-[#F7F5EE]">
                      Prioritised Discovery &amp; Response Tracking
                    </h3>
                  </div>

                  <div className="mt-5 space-y-3">
                    {demoBrief.prioritisedQuestions.slice(0, 2).map((q) => {
                      const resolved = Boolean(resolvedQuestionIds[q.id]);
                      return (
                        <div
                          key={q.id}
                          className="rounded-xl border border-white/[0.06] bg-[#0E1015] p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#9A9E96]">
                              <span className="font-mono font-semibold text-[#E07A5F]">
                                {q.priority}
                              </span>{' '}
                              · {q.targetStakeholder}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setResolvedQuestionIds((prev) => ({
                                  ...prev,
                                  [q.id]: !prev[q.id],
                                }))
                              }
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition-colors ${
                                resolved
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-[#171A21] text-[#FF7135] hover:bg-[#1E222B]'
                              }`}
                            >
                              {resolved ? (
                                <>
                                  <Check className="h-3 w-3" />
                                  Resolved
                                </>
                              ) : (
                                'Log Sample Answer'
                              )}
                            </button>
                          </div>
                          <p className="mt-1.5 text-xs font-medium leading-relaxed text-[#F7F5EE]">
                            {q.question}
                          </p>
                          {resolved && (
                            <p className="mt-2 rounded-lg border border-white/[0.06] bg-[#050605] px-2.5 py-1.5 text-[11px] text-[#FF7135]">
                              {q.answerNotes ||
                                'Confirmed SOC 2 Type II audit trail and hardware-key MFA for high-value payouts.'}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </SpatialCard>
              </motion.div>
            </div>
          </div>
        </section>

        {/* SECTION 7: FEATURE GRID */}
        <section id="features" className="scroll-mt-16 border-t border-white/[0.06] py-20 lg:py-24">
          <div className="mx-auto max-w-6xl px-4 sm:px-8">
            <motion.div {...revealProps(0)} className="max-w-2xl">
              <p className="text-xs font-medium text-[#FF7135]">Platform Capabilities</p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#F7F5EE] sm:text-4xl">
                Built for engineering rigor before the first sprint.
              </h2>
            </motion.div>

            <div className="mt-12 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {FEATURE_GRID_ITEMS.map((feat, idx) => {
                const Icon = feat.icon;
                return (
                  <motion.div key={feat.title} {...revealProps(0.04 * idx)}>
                    <SpatialCard tiltIntensity="subtle" className="h-full p-5">
                      <div className="surface-well inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#FF7135]">
                        <Icon className="h-4 w-4" />
                      </div>
                      <h3 className="mt-4 font-display text-base font-semibold text-[#F7F5EE]">
                        {feat.title}
                      </h3>
                      <p className="mt-2 text-xs leading-relaxed text-[#9A9E96]">
                        {feat.description}
                      </p>
                    </SpatialCard>
                  </motion.div>
                );
              })}
            </div>
          </div>
        </section>

        {/* SECTION 8: INTERACTIVE DEMONSTRATION */}
        <section
          id="demo"
          className="scroll-mt-16 border-t border-white/[0.06] bg-[#0B0C10]/60 py-20 lg:py-24"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-8">
            <motion.div {...revealProps(0)} className="max-w-2xl">
              <p className="text-xs font-medium text-[#FF7135]">Live Preview</p>
              <h2 className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#F7F5EE] sm:text-4xl">
                Explore a structured brief in real time.
              </h2>
              <p className="mt-2 text-sm text-[#9A9E96]">
                Switch between Overview, Requirements, Scope Risks, and Client Questions
                using local demonstration data.
              </p>
            </motion.div>

            <motion.div {...revealProps(0.08)} className="mt-10">
              <InteractiveDemoSection onStartAnalyzing={onAnalyzeProject} />
            </motion.div>
          </div>
        </section>

        {/* SECTION 9: FINAL CTA */}
        <section className="border-t border-white/[0.06] py-20 lg:py-24">
          <div className="mx-auto max-w-4xl px-4 text-center sm:px-8">
            <motion.div
              {...revealProps(0)}
              className="surface-tactile rounded-2xl px-6 py-14 sm:px-12"
            >
              <div className="mx-auto mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-[#0C0E13] text-[#FF7135]">
                <Compass className="h-5 w-5" />
              </div>
              <h2 className="font-display text-3xl font-semibold tracking-tight text-[#F7F5EE] sm:text-4xl [text-wrap:balance]">
                Build with clarity. Deliver with confidence.
              </h2>
              <p className="mx-auto mt-3 max-w-lg text-sm text-[#9A9E96] sm:text-base">
                Give every project a clearer starting point.
              </p>
              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onAnalyzeProject}
                  className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-6 py-3 text-sm font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_12px_28px_-8px_rgba(214,184,124,0.45)] transition-all hover:brightness-105 active:scale-[0.985] whitespace-nowrap shrink-0"
                >
                  Start Analyzing
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={onOpenWorkspace}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#12141A] px-5 py-3 text-sm font-medium text-[#F7F5EE] transition-colors hover:border-white/20 hover:text-[#F7F5EE] whitespace-nowrap shrink-0"
                >
                  <Layers className="h-4 w-4" />
                  Open Workspace
                </button>
              </div>
            </motion.div>
          </div>
        </section>
      </main>

      {/* SECTION 10: FOOTER */}
      <footer className="border-t border-white/[0.06] bg-[#08090C] py-12">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 sm:px-8 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="2"
                  y="2"
                  width="20"
                  height="20"
                  rx="4"
                  stroke="#FF7135"
                  strokeWidth="1.75"
                />
                <path
                  d="M15.5 8.5A5 5 0 1 0 15.5 15.5"
                  stroke="#F7F5EE"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                />
                <circle cx="15.5" cy="12" r="1.5" fill="#FF7135" />
              </svg>
              <span className="font-display text-base font-semibold tracking-[0.06em] text-[#F7F5EE]">
                CLARIVO
              </span>
            </div>
            <p className="mt-2 text-xs text-[#7B8290]">
              Turn ambiguity into clarity. <span className="mx-2 text-white/20">&bull;</span> Developed by Team Shift
            </p>
          </div>

          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#9A9E96]"
          >
            <button
              type="button"
              onClick={() => scrollToSection('product')}
              className="transition-colors hover:text-[#F7F5EE]"
            >
              Product
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('features')}
              className="transition-colors hover:text-[#F7F5EE]"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('how-it-works')}
              className="transition-colors hover:text-[#F7F5EE]"
            >
              How It Works
            </button>
            <button
              type="button"
              onClick={() => setInfoModal('privacy')}
              className="transition-colors hover:text-[#F7F5EE]"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => setInfoModal('terms')}
              className="transition-colors hover:text-[#F7F5EE]"
            >
              Terms
            </button>
            <button
              type="button"
              onClick={() => setInfoModal('contact')}
              className="transition-colors hover:text-[#F7F5EE]"
            >
              Contact
            </button>
          </nav>
        </div>
      </footer>

      {/* Footer Information Modal (Privacy / Terms / Contact) */}
      <AnimatePresence>
        {infoModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setInfoModal(null)}
              className="absolute inset-0 bg-black/75 backdrop-blur-sm"
            />
            <motion.div
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
              className="surface-tactile relative z-10 w-full max-w-md rounded-2xl p-6"
              role="dialog"
              aria-modal="true"
            >
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                <h3 className="font-display text-base font-semibold capitalize text-[#F7F5EE]">
                  {infoModal === 'privacy'
                    ? 'Privacy & Storage'
                    : infoModal === 'terms'
                      ? 'Workspace Terms'
                      : 'Contact CLARIVO'}
                </h3>
                <button
                  type="button"
                  onClick={() => setInfoModal(null)}
                  aria-label="Close modal"
                  className="rounded-lg p-1 text-[#9A9E96] hover:bg-[#171A22] hover:text-[#F7F5EE]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#9A9E96]">
                {infoModal === 'privacy' && (
                  <>
                    <p>
                      CLARIVO stores your analyzed project briefs directly in your
                      browser&apos;s local storage by default, requiring no login.
                    </p>
                    <p>
                      Submitted client text is processed strictly on the server via the
                      Gemini API during analysis. If you enable optional Google Sign-In,
                      your projects sync securely to your private Firestore workspace.
                    </p>
                  </>
                )}

                {infoModal === 'terms' && (
                  <>
                    <p>
                      CLARIVO generates structured engineering and product briefs to assist
                      scoping and discovery workflows. Always validate extracted
                      requirements, compliance obligations, and delivery milestones with
                      stakeholders prior to signing contracts.
                    </p>
                  </>
                )}

                {infoModal === 'contact' && (
                  <>
                    <p>
                      Ready to test CLARIVO with a live client email or RFP? Launch the
                      Requirement Intake workspace directly—no account required.
                    </p>
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setInfoModal(null);
                          onAnalyzeProject();
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-4 py-2 text-xs font-semibold text-[#080908]"
                      >
                        Analyze a Project
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
