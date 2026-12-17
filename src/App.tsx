import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Cloud,
  CloudOff,
  Compass,
  FilePlus2,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  Menu,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ClientPortalView } from './components/ClientPortalView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { IntakeView, type PipelineProgressState } from './components/IntakeView.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { TransitionOverlay } from './components/TransitionOverlay.tsx';
import type { WorkspaceTab } from './components/BriefWorkspace.tsx';

const BriefWorkspace = lazy(() =>
  import('./components/BriefWorkspace.tsx').then((m) => ({
    default: m.BriefWorkspace,
  }))
);
import {
  consumePendingAuthError,
  deleteProjectFromFirestore,
  fetchUserProjectsFromFirestore,
  formatFirebaseAuthError,
  getFirebaseAuthHeaders,
  isFirestoreAssumptionsConstraintsEnabled,
  saveProjectToFirestore,
  signInWithGoogle,
  signOutUser,
  subscribeToAuth,
} from './lib/firebase.ts';
import { computeLiveReadiness } from './lib/readiness.ts';
import {
  fetchWithTimeout,
  formatClientFetchException,
  parseApiErrorResponse,
} from './lib/apiError.ts';
import {
  loadProjects,
  removeProject,
  saveProjects,
  upsertProject,
} from './lib/storage.ts';
import { hydrateLegacyBriefMetadata } from './lib/evidence.ts';
import { validateAnalysisBrief } from './lib/validation.ts';
import type {
  AnalysisBrief,
  ClarivoProject,
  SourceDocumentMeta,
} from './types/clarivo.ts';

type ActiveView = 'landing' | 'dashboard' | 'intake' | 'brief';
type CloudSyncState = 'local' | 'syncing' | 'synced' | 'error';

export default function App() {
  const portalToken =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('portal')?.trim() || null
      : null;

  const shouldReduceMotion = useReducedMotion();
  const [projects, setProjects] = useState<ClarivoProject[]>(() => loadProjects());
  const [activeView, setActiveView] = useState<ActiveView>('landing');
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [initialBriefTab, setInitialBriefTab] = useState<WorkspaceTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [isTransitioning, setIsTransitioning] = useState(false);
  const [transitionTargetName, setTransitionTargetName] = useState('Workspace');

  const triggerViewTransition = (targetName: string, action: () => void) => {
    if (shouldReduceMotion) {
      action();
      return;
    }
    setTransitionTargetName(targetName);
    setIsTransitioning(true);
    window.setTimeout(() => {
      action();
    }, 450);
    window.setTimeout(() => {
      setIsTransitioning(false);
    }, 950);
  };

  // Firebase Auth & Cloud Sync state (optional for hackathon demo; zero login wall)
  const [user, setUser] = useState<User | null>(null);
  const [cloudState, setCloudState] = useState<CloudSyncState>('local');
  const [cloudError, setCloudError] = useState<string | null>(null);
  const cloudKnownIdsRef = useRef<Set<string>>(new Set());
  const debounceSaveTimerRef = useRef<number | null>(null);

  // Intake prefill state (used when re-analyzing an existing brief's source email)
  const [intakePrefill, setIntakePrefill] = useState<{
    rawInput: string;
    titleHint: string;
    clientHint: string;
    targetProjectId?: string;
    documents?: SourceDocumentMeta[];
  }>({
    rawInput: '',
    titleHint: '',
    clientHint: '',
    documents: [],
  });

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [pipelineState, setPipelineState] = useState<PipelineProgressState | null>(null);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const analyzeInFlightRef = useRef(false);

  useEffect(() => {
    void consumePendingAuthError().then((redirectErr) => {
      if (redirectErr) {
        setCloudError(redirectErr);
        setCloudState('error');
      }
    });

    const unsubscribe = subscribeToAuth(async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        cloudKnownIdsRef.current = new Set();
        setCloudState('local');
        return;
      }

      setCloudState('syncing');
      setCloudError(null);
      try {
        const remoteProjects = await fetchUserProjectsFromFirestore(nextUser.uid);
        const remoteIds = new Set(remoteProjects.map((p) => p.id));
        cloudKnownIdsRef.current = remoteIds;

        const localList = loadProjects();
        const localOnly = localList.filter((lp) => !remoteIds.has(lp.id));

        for (const lp of localOnly) {
          await saveProjectToFirestore(nextUser.uid, lp, 'create');
          cloudKnownIdsRef.current.add(lp.id);
        }

        const merged = [...localOnly, ...remoteProjects].sort(
          (a, b) =>
            new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
        );
        saveProjects(merged);
        setProjects(merged);
        setCloudState('synced');
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Unable to sync with Firestore.';
        setCloudError(msg);
        setCloudState('error');
      }
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    return () => {
      if (debounceSaveTimerRef.current) {
        window.clearTimeout(debounceSaveTimerRef.current);
      }
    };
  }, []);

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? null;

  const scheduleCloudSave = (projectToSave: ClarivoProject) => {
    if (!user) return;
    if (debounceSaveTimerRef.current) {
      window.clearTimeout(debounceSaveTimerRef.current);
    }
    setCloudState('syncing');
    debounceSaveTimerRef.current = window.setTimeout(async () => {
      try {
        const mode = cloudKnownIdsRef.current.has(projectToSave.id)
          ? 'update'
          : 'create';
        await saveProjectToFirestore(user.uid, projectToSave, mode);
        cloudKnownIdsRef.current.add(projectToSave.id);
        setCloudState('synced');
        setCloudError(null);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Cloud sync failed.';
        setCloudError(msg);
        setCloudState('error');
      }
    }, 1200);
  };

  const openLanding = () => {
    triggerViewTransition('Product Overview', () => {
      setActiveView('landing');
      setAnalyzeError(null);
      setMobileNavOpen(false);
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
  };

  const openDashboard = () => {
    triggerViewTransition('Dashboard', () => {
      setActiveView('dashboard');
      setAnalyzeError(null);
      setMobileNavOpen(false);
    });
  };

  const openNewIntake = () => {
    triggerViewTransition('New Analysis', () => {
      setIntakePrefill({ rawInput: '', titleHint: '', clientHint: '', documents: [] });
      setAnalyzeError(null);
      setActiveView('intake');
      setMobileNavOpen(false);
    });
  };

  const openProject = (projectId: string, tab: WorkspaceTab = 'overview') => {
    const proj = projects.find((p) => p.id === projectId);
    const title = proj ? proj.brief.projectTitle : 'Project Brief';
    triggerViewTransition(title, () => {
      setActiveProjectId(projectId);
      setInitialBriefTab(tab);
      setActiveView('brief');
      setMobileNavOpen(false);
    });
  };

  const handleDeleteProject = async (projectId: string) => {
    const next = removeProject(projectId);
    setProjects(next);
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
      setActiveView('dashboard');
    }

    if (user && cloudKnownIdsRef.current.has(projectId)) {
      setCloudState('syncing');
      try {
        await deleteProjectFromFirestore(user.uid, projectId);
        cloudKnownIdsRef.current.delete(projectId);
        setCloudState('synced');
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Failed to delete from cloud.';
        setCloudError(msg);
        setCloudState('error');
      }
    }
  };

  const handleReanalyzeSource = (project: ClarivoProject) => {
    setIntakePrefill({
      rawInput: project.rawInput,
      titleHint: project.brief.projectTitle,
      clientHint: project.brief.clientName,
      targetProjectId: project.id,
      documents: project.brief.documents || [],
    });
    setAnalyzeError(null);
    setActiveView('intake');
  };

  const persistProjectImmediate = (savedProject: ClarivoProject) => {
    const nextProjects = upsertProject(savedProject);
    setProjects(nextProjects);
    setActiveProjectId(savedProject.id);
    if (user) {
      setCloudState('syncing');
      const mode = cloudKnownIdsRef.current.has(savedProject.id)
        ? 'update'
        : 'create';
      saveProjectToFirestore(user.uid, savedProject, mode)
        .then(() => {
          cloudKnownIdsRef.current.add(savedProject.id);
          setCloudState('synced');
          setCloudError(null);
        })
        .catch((err) => {
          setCloudError(err instanceof Error ? err.message : 'Cloud sync error');
          setCloudState('error');
        });
    }
  };

  const runEnrichmentStages = async (
    baseProject: ClarivoProject
  ): Promise<boolean> => {
    let workingBrief = baseProject.brief;

    // Stage 3: Map Requirement Dependencies (if not already populated)
    if (!workingBrief.dependencies || workingBrief.dependencies.length === 0) {
      setPipelineState({
        stage: 3,
        total: 5,
        label: 'Mapping requirement & technical dependencies...',
        partialProjectId: baseProject.id,
      });
      try {
        const authHeaders = await getFirebaseAuthHeaders();
        const depRes = await fetchWithTimeout(
          '/api/dependencies/suggest',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({ brief: workingBrief }),
          },
          90_000
        );
        if (!depRes.ok) {
          const parsedErr = await parseApiErrorResponse(depRes, 'Dependency mapping');
          setAnalyzeError(
            `${parsedErr.message} Your core extracted brief was saved.`
          );
          setPipelineState({
            stage: 3,
            total: 5,
            label: 'Dependency mapping failed',
            failedStage: 'dependencies',
            partialProjectId: baseProject.id,
          });
          return false;
        }
        const depBody = await depRes.json().catch(() => null);
        if (Array.isArray(depBody?.dependencies)) {
          workingBrief = { ...workingBrief, dependencies: depBody.dependencies };
          persistProjectImmediate({
            ...baseProject,
            updatedAt: new Date().toISOString(),
            brief: workingBrief,
          });
        }
      } catch (err) {
        const parsedErr = formatClientFetchException(err, 'Dependency mapping');
        setAnalyzeError(
          `${parsedErr.message} Your core extracted brief was saved.`
        );
        setPipelineState({
          stage: 3,
          total: 5,
          label: 'Dependency mapping failed',
          failedStage: 'dependencies',
          partialProjectId: baseProject.id,
        });
        return false;
      }
    }

    // Stage 4: Generate Draft QA Test Cases for Must-Have / core requirements
    if (!workingBrief.testCases || workingBrief.testCases.length === 0) {
      setPipelineState({
        stage: 4,
        total: 5,
        label: 'Drafting QA acceptance criteria & test cases...',
        partialProjectId: baseProject.id,
      });
      const mustIds = workingBrief.confirmedRequirements
        .filter((r) => r.priority === 'Must-Have')
        .slice(0, 5)
        .map((r) => r.id);
      try {
        const authHeaders = await getFirebaseAuthHeaders();
        const tcRes = await fetchWithTimeout(
          '/api/test-cases/generate',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({
              brief: workingBrief,
              requirementIds: mustIds.length > 0 ? mustIds : undefined,
            }),
          },
          90_000
        );
        if (!tcRes.ok) {
          const parsedErr = await parseApiErrorResponse(tcRes, 'QA test generation');
          setAnalyzeError(
            `${parsedErr.message} Your extracted brief and dependencies were saved.`
          );
          setPipelineState({
            stage: 4,
            total: 5,
            label: 'QA draft generation failed',
            failedStage: 'test-cases',
            partialProjectId: baseProject.id,
          });
          return false;
        }
        const tcBody = await tcRes.json().catch(() => null);
        if (Array.isArray(tcBody?.testCases)) {
          workingBrief = { ...workingBrief, testCases: tcBody.testCases };
          persistProjectImmediate({
            ...baseProject,
            updatedAt: new Date().toISOString(),
            brief: workingBrief,
          });
        }
      } catch (err) {
        const parsedErr = formatClientFetchException(err, 'QA test generation');
        setAnalyzeError(
          `${parsedErr.message} Your extracted brief and dependencies were saved.`
        );
        setPipelineState({
          stage: 4,
          total: 5,
          label: 'QA draft generation failed',
          failedStage: 'test-cases',
          partialProjectId: baseProject.id,
        });
        return false;
      }
    }

    setPipelineState({
      stage: 5,
      total: 5,
      label: 'Finalizing live readiness & opening workspace...',
    });
    return true;
  };

  const handleAnalyze = async (payload: {
    rawInput: string;
    projectTitleHint?: string;
    clientNameHint?: string;
    documents?: SourceDocumentMeta[];
  }) => {
    if (analyzeInFlightRef.current) return;
    analyzeInFlightRef.current = true;
    setIsAnalyzing(true);
    setAnalyzeError(null);
    setPipelineState({
      stage: 1,
      total: 5,
      label: 'Validating & preparing source documents...',
    });

    try {
      setPipelineState({
        stage: 2,
        total: 5,
        label: 'Extracting requirements, evidence, risks & conflicts...',
      });
      const authHeaders = await getFirebaseAuthHeaders();
      const response = await fetchWithTimeout(
        '/api/analyze',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            rawInput: payload.rawInput,
            projectTitleHint: payload.projectTitleHint,
            clientNameHint: payload.clientNameHint,
            deferDependencies: true,
          }),
        },
        90_000
      );

      if (!response.ok) {
        const parsedErr = await parseApiErrorResponse(response, 'Requirement analysis');
        setAnalyzeError(parsedErr.message);
        setPipelineState(null);
        return;
      }

      const body = await response.json().catch(() => null);
      if (!body || typeof body !== 'object' || !('brief' in body)) {
        setAnalyzeError(
          'Analysis server returned an invalid JSON payload (missing brief). Please try again.'
        );
        setPipelineState(null);
        return;
      }

      const validated = validateAnalysisBrief(body.brief);
      if (!validated.success) {
        setAnalyzeError(validated.error);
        setPipelineState(null);
        return;
      }

      const now = new Date().toISOString();
      const existingTarget = intakePrefill.targetProjectId
        ? projects.find((p) => p.id === intakePrefill.targetProjectId)
        : undefined;

      const preservedDocuments =
        payload.documents && payload.documents.length > 0
          ? payload.documents
          : existingTarget?.brief.documents &&
              (!payload.rawInput.includes('=== SOURCE DOCUMENT:') ||
                existingTarget.brief.documents.some((d) =>
                  payload.rawInput.includes(`=== SOURCE DOCUMENT: ${d.name} ===`)
                ))
            ? existingTarget.brief.documents
            : [];

      const finalBrief = hydrateLegacyBriefMetadata(
        {
          ...validated.data,
          documents: preservedDocuments,
        },
        payload.rawInput
      );

      const savedProject: ClarivoProject = {
        id: existingTarget?.id ?? `clarivo-${Date.now()}`,
        rawInput: payload.rawInput,
        createdAt: existingTarget?.createdAt ?? now,
        updatedAt: now,
        brief: finalBrief,
      };

      // Immediately persist Stage 2 core brief so downstream failures never discard extracted work
      persistProjectImmediate(savedProject);

      const completed = await runEnrichmentStages(savedProject);
      if (completed) {
        setIntakePrefill({ rawInput: '', titleHint: '', clientHint: '', documents: [] });
        setPipelineState(null);
        setInitialBriefTab('overview');
        setActiveView('brief');
      } else {
        setIntakePrefill({
          rawInput: payload.rawInput,
          titleHint: payload.projectTitleHint || '',
          clientHint: payload.clientNameHint || '',
          targetProjectId: savedProject.id,
          documents: preservedDocuments,
        });
      }
    } catch (err) {
      const parsedErr = formatClientFetchException(err, 'Requirement analysis');
      setAnalyzeError(parsedErr.message);
      setPipelineState(null);
    } finally {
      analyzeInFlightRef.current = false;
      setIsAnalyzing(false);
    }
  };

  const handleRetryPartialStages = async () => {
    if (analyzeInFlightRef.current || !pipelineState?.partialProjectId) return;
    const partial = projects.find((p) => p.id === pipelineState.partialProjectId);
    if (!partial) return;
    analyzeInFlightRef.current = true;
    setIsAnalyzing(true);
    setAnalyzeError(null);
    try {
      const ok = await runEnrichmentStages(partial);
      if (ok) {
        setIntakePrefill({ rawInput: '', titleHint: '', clientHint: '', documents: [] });
        setPipelineState(null);
        setInitialBriefTab('overview');
        setActiveView('brief');
      }
    } finally {
      analyzeInFlightRef.current = false;
      setIsAnalyzing(false);
    }
  };

  const handleUpdateBrief = (updater: (prev: AnalysisBrief) => AnalysisBrief) => {
    if (!activeProject) return;
    const updatedProject: ClarivoProject = {
      ...activeProject,
      updatedAt: new Date().toISOString(),
      brief: updater(activeProject.brief),
    };
    const nextProjects = upsertProject(updatedProject);
    setProjects(nextProjects);
    scheduleCloudSave(updatedProject);
  };

  const handleSignIn = async (): Promise<boolean> => {
    setCloudError(null);
    try {
      const signedInUser = await signInWithGoogle();
      return Boolean(signedInUser);
    } catch (err) {
      const msg = formatFirebaseAuthError(err);
      setCloudError(msg);
      setCloudState('error');
      return false;
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
  };

  const cloudAssumptionsEnabled = isFirestoreAssumptionsConstraintsEnabled();
  const hasLocalOnlyAssumptionsOrConstraints =
    !cloudAssumptionsEnabled &&
    Boolean(
      (activeProject?.brief.assumptions && activeProject.brief.assumptions.length > 0) ||
        (activeProject?.brief.constraints && activeProject.brief.constraints.length > 0)
    );

  const syncStatusLabel = !user
    ? 'Auto-saved locally'
    : cloudState === 'syncing'
      ? 'Syncing to cloud...'
      : cloudState === 'error'
        ? 'Saved locally (cloud sync retry needed)'
        : hasLocalOnlyAssumptionsOrConstraints
          ? 'Synced to cloud (assumptions & constraints local only)'
          : 'Synced to cloud & local';

  const breadcrumbLabel =
    activeView === 'dashboard'
      ? 'Dashboard'
      : activeView === 'intake'
        ? 'Requirement Intake'
        : activeProject
          ? activeProject.brief.projectTitle
          : 'Project Brief';

  const renderCloudPanel = () => (
    <div className="border-t border-[#1E2128] p-4">
      {user ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex min-w-0 items-center gap-1.5 text-[#FF7135]">
              <Cloud className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-medium">
                {user.email || user.displayName || 'Cloud Synced'}
              </span>
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out of cloud sync"
              className="rounded p-1 text-[#9A9E96] hover:bg-[#181B21] hover:text-[#F7F5EE]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-[#737A87]">
            {cloudState === 'syncing'
              ? 'Syncing changes to Firestore...'
              : cloudState === 'error'
                ? 'Cloud sync warning — edits kept locally'
                : cloudAssumptionsEnabled
                  ? 'Firestore cloud sync active'
                  : 'Firestore cloud sync active (assumptions & constraints stay local)'}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs text-[#9A9E96]">
            <CloudOff className="h-3.5 w-3.5 shrink-0" />
            <span>Local workspace mode</span>
          </div>
          <button
            type="button"
            onClick={handleSignIn}
            className="w-full rounded-lg border border-[#2B2F38] bg-[#14171C] px-3 py-1.5 text-xs font-medium text-[#F7F5EE] transition-colors hover:border-[#FF7135]/60 hover:text-[#FF7135]"
          >
            Sign in for Cloud Sync
          </button>
        </div>
      )}
      {cloudError && (
        <div className="mt-2 rounded border border-red-500/25 bg-red-950/30 p-2 text-[11px] leading-relaxed text-red-300 break-words">
          {cloudError}
        </div>
      )}
    </div>
  );

  if (portalToken) {
    return <ClientPortalView token={portalToken} />;
  }

  if (activeView === 'landing') {
    return (
      <>
        <TransitionOverlay isTransitioning={isTransitioning} targetViewName={transitionTargetName} />
        <LandingPage
          user={user}
          projectCount={projects.length}
          authError={cloudError}
          onDismissAuthError={() => setCloudError(null)}
          onAnalyzeProject={openNewIntake}
          onOpenWorkspace={openDashboard}
          onSignIn={async () => {
            const signedIn = await handleSignIn();
            if (signedIn) {
              setActiveView('dashboard');
            }
          }}
        />
      </>
    );
  }

  return (
    <div className="relative flex min-h-screen bg-spatial-canvas text-[#F7F5EE]">
      <TransitionOverlay isTransitioning={isTransitioning} targetViewName={transitionTargetName} />
      {/* Subtle architectural top perspective grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[420px] bg-spatial-grid"
      />

      {/* Atmospheric midnight-navy & muted-indigo depth when on the 3rd view (Intake) */}
      <AnimatePresence>
        {activeView === 'intake' && (
          <motion.div
            key="intake-ambient-backdrop"
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: shouldReduceMotion ? 0 : 0.4, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-none fixed inset-0 z-0"
            style={{
              backgroundImage: [
                'linear-gradient(165deg, rgba(9, 10, 13, 0.25) 0%, rgba(16, 26, 43, 0.58) 48%, rgba(9, 10, 13, 0.72) 100%)',
                'radial-gradient(ellipse 62% 48% at 72% 24%, rgba(52, 58, 104, 0.24), transparent 72%)',
                'radial-gradient(ellipse 46% 42% at 24% 72%, rgba(214, 184, 124, 0.065), transparent 72%)',
                'radial-gradient(ellipse 42% 36% at 86% 80%, rgba(110, 145, 184, 0.07), transparent 70%)',
              ].join(', '),
            }}
          />
        )}
      </AnimatePresence>

      {/* Desktop Sidebar */}
      <aside className="relative z-20 hidden w-64 shrink-0 flex-col border-r border-white/[0.06] bg-[#0B0C10]/95 lg:flex">
        <div className="flex h-16 items-center border-b border-white/[0.06] px-6">
          <button
            type="button"
            onClick={openDashboard}
            className="flex items-center gap-2.5 text-left focus:outline-none"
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
            <span className="font-display text-lg font-semibold tracking-[0.06em] text-[#F7F5EE] whitespace-nowrap">
              CLARIVO
            </span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-5">
          <nav className="space-y-1" aria-label="Main navigation">
            <button
              type="button"
              onClick={openDashboard}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-all active:scale-[0.985] whitespace-nowrap ${
                activeView === 'dashboard'
                  ? 'bg-[#171A22] text-[#FF7135] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                  : 'text-[#9A9E96] hover:bg-[#13161D] hover:text-[#F7F5EE]'
              }`}
            >
              <LayoutDashboard className="h-4 w-4 shrink-0" />
              Dashboard
            </button>

            <button
              type="button"
              onClick={openNewIntake}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-all active:scale-[0.985] whitespace-nowrap ${
                activeView === 'intake'
                  ? 'bg-[#171A22] text-[#FF7135] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                  : 'text-[#9A9E96] hover:bg-[#13161D] hover:text-[#F7F5EE]'
              }`}
            >
              <FilePlus2 className="h-4 w-4 shrink-0" />
              New Analysis
            </button>

            <button
              type="button"
              onClick={openLanding}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-[#9A9E96] transition-all hover:bg-[#13161D] hover:text-[#F7F5EE] active:scale-[0.985] whitespace-nowrap"
            >
              <Compass className="h-4 w-4 shrink-0" />
              Product Overview
            </button>
          </nav>

          <div className="mt-8 px-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#737A87]">Saved Briefs</span>
              <span className="font-mono text-xs tabular-nums text-[#737A87]">
                {projects.length}
              </span>
            </div>

            <div className="mt-2.5 space-y-1">
              {projects.length === 0 ? (
                <p className="py-2 text-xs text-[#5E6573]">
                  Analyzed projects appear here.
                </p>
              ) : (
                projects.slice(0, 10).map((p) => {
                  const isCurrent = activeView === 'brief' && activeProjectId === p.id;
                  const live = computeLiveReadiness(p.brief).adjustedScore;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => openProject(p.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                        isCurrent
                          ? 'bg-[#181B21] text-[#F7F5EE] font-medium'
                          : 'text-[#9A9E96] hover:bg-[#14171C] hover:text-[#F7F5EE]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#FF7135]/80" />
                        <span className="truncate">{p.brief.projectTitle}</span>
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-[#9A9E96] shrink-0">
                        {live}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {renderCloudPanel()}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 flex w-72 flex-col border-r border-[#22251F] bg-[#0E1013]">
            <div className="flex-1 overflow-y-auto p-5">
              <div className="flex items-center justify-between border-b border-[#1E2128] pb-4">
                <span className="font-display text-lg font-semibold tracking-[0.06em] text-[#F7F5EE]">
                  CLARIVO
                </span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="rounded-md p-1.5 text-[#9A9E96] hover:text-[#F7F5EE]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="mt-4 space-y-1">
                <button
                  type="button"
                  onClick={openDashboard}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-[#F7F5EE] hover:bg-[#181B21]"
                >
                  <LayoutDashboard className="h-4 w-4 text-[#FF7135]" />
                  Dashboard
                </button>
                <button
                  type="button"
                  onClick={openNewIntake}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-[#F7F5EE] hover:bg-[#181B21]"
                >
                  <FilePlus2 className="h-4 w-4 text-[#FF7135]" />
                  New Analysis
                </button>
                <button
                  type="button"
                  onClick={openLanding}
                  className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium text-[#9A9E96] hover:bg-[#181B21] hover:text-[#F7F5EE]"
                >
                  <Compass className="h-4 w-4 text-[#FF7135]" />
                  Product Overview
                </button>
              </div>

              {projects.length > 0 && (
                <div className="mt-6 border-t border-[#1E2128] pt-4">
                  <p className="px-3 text-xs font-medium text-[#737A87]">Saved Briefs</p>
                  <div className="mt-2 space-y-1">
                    {projects.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => openProject(p.id)}
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs text-[#9A9E96] hover:bg-[#181B21] hover:text-[#F7F5EE]"
                      >
                        <span className="truncate">{p.brief.projectTitle}</span>
                        <span className="font-mono tabular-nums text-[#FF7135]">
                          {computeLiveReadiness(p.brief).adjustedScore}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            {renderCloudPanel()}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-white/[0.06] bg-[#080908]/95 px-4 sm:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation"
              className="rounded-lg p-2 text-[#9A9E96] hover:bg-[#16181D] hover:text-[#F7F5EE] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="flex min-w-0 items-center gap-2 text-xs text-[#9A9E96]">
              <button
                type="button"
                onClick={openDashboard}
                className="font-display font-semibold tracking-wider text-[#F7F5EE] hover:text-[#FF7135] whitespace-nowrap lg:hidden"
              >
                CLARIVO
              </button>
              <span className="lg:hidden" aria-hidden="true">
                /
              </span>
              <span className="hidden font-medium text-[#9A9E96] lg:inline whitespace-nowrap">
                Workspace
              </span>
              <span className="hidden lg:inline" aria-hidden="true">
                /
              </span>
              <span className="truncate font-medium text-[#F7F5EE]">
                {breadcrumbLabel}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {activeView !== 'intake' && (
              <button
                type="button"
                onClick={openNewIntake}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-b from-[#FF7135] to-[#FF963D] px-3.5 py-2 text-xs font-semibold text-[#080908] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_8px_20px_-6px_rgba(214,184,124,0.45)] transition-all hover:brightness-105 active:scale-[0.98] whitespace-nowrap shrink-0"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                New Analysis
              </button>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-7 sm:px-8 sm:py-9">
          <AnimatePresence mode="wait">
            <motion.div
              key={`${activeView}-${activeProjectId ?? 'none'}`}
              initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
              transition={{
                duration: shouldReduceMotion ? 0 : 0.24,
                ease: [0.16, 1, 0.3, 1],
              }}
            >
              {activeView === 'dashboard' && (
                <DashboardView
                  projects={projects}
                  onOpenProject={openProject}
                  onDeleteProject={handleDeleteProject}
                  onStartNewAnalysis={openNewIntake}
                  isLoadingCloud={cloudState === 'syncing'}
                />
              )}

              {activeView === 'intake' && (
                <IntakeView
                  initialRawInput={intakePrefill.rawInput}
                  initialTitleHint={intakePrefill.titleHint}
                  initialClientHint={intakePrefill.clientHint}
                  initialDocuments={intakePrefill.documents}
                  isAnalyzing={isAnalyzing}
                  pipelineState={pipelineState}
                  errorMessage={analyzeError}
                  onAnalyze={handleAnalyze}
                  onRetryPartialStages={handleRetryPartialStages}
                  onOpenPartialBrief={(id) => {
                    setPipelineState(null);
                    setAnalyzeError(null);
                    openProject(id, 'overview');
                  }}
                  onCancel={openDashboard}
                />
              )}

              {activeView === 'brief' && activeProject && (
                <Suspense
                  fallback={
                    <div className="surface-tactile rounded-xl p-8 text-sm text-[#9A9E96]">
                      Loading Brief Workspace...
                    </div>
                  }
                >
                  <BriefWorkspace
                    project={activeProject}
                    initialTab={initialBriefTab}
                    onUpdateBrief={handleUpdateBrief}
                    onBackToDashboard={openDashboard}
                    onReanalyzeSource={handleReanalyzeSource}
                    syncStatusLabel={syncStatusLabel}
                  />
                </Suspense>
              )}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
