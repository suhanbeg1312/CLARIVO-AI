import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseAppletConfig from '../../firebase-applet-config.json';
import { hydrateLegacyBriefMetadata } from './evidence.ts';
import { validateAnalysisBrief } from './validation.ts';
import type { AnalysisBrief, ClarivoProject } from '../types/clarivo.ts';

interface ResolvedFirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  firestoreDatabaseId?: string;
}

function readClientEnv(key: string): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
  const val = env?.[key];
  return typeof val === 'string' ? val.trim() : '';
}

function resolveFirebaseConfig(): ResolvedFirebaseConfig {
  const envApiKey = readClientEnv('VITE_FIREBASE_API_KEY');
  const envAuthDomain = readClientEnv('VITE_FIREBASE_AUTH_DOMAIN');
  const envProjectId = readClientEnv('VITE_FIREBASE_PROJECT_ID');
  const envStorageBucket = readClientEnv('VITE_FIREBASE_STORAGE_BUCKET');
  const envMessagingSenderId = readClientEnv('VITE_FIREBASE_MESSAGING_SENDER_ID');
  const envAppId = readClientEnv('VITE_FIREBASE_APP_ID');
  const envDatabaseId = readClientEnv('VITE_FIREBASE_DATABASE_ID');

  const hasCompleteEnvOverride = Boolean(
    envApiKey && envAuthDomain && envProjectId && envAppId
  );

  if (hasCompleteEnvOverride) {
    return {
      apiKey: envApiKey,
      authDomain: envAuthDomain,
      projectId: envProjectId,
      storageBucket: envStorageBucket || `${envProjectId}.firebasestorage.app`,
      messagingSenderId: envMessagingSenderId || firebaseAppletConfig.messagingSenderId,
      appId: envAppId,
      firestoreDatabaseId: envDatabaseId || firebaseAppletConfig.firestoreDatabaseId,
    };
  }

  return {
    apiKey: firebaseAppletConfig.apiKey,
    authDomain: firebaseAppletConfig.authDomain,
    projectId: firebaseAppletConfig.projectId,
    storageBucket: firebaseAppletConfig.storageBucket,
    messagingSenderId: firebaseAppletConfig.messagingSenderId,
    appId: firebaseAppletConfig.appId,
    firestoreDatabaseId: envDatabaseId || firebaseAppletConfig.firestoreDatabaseId,
  };
}

const resolvedFirebaseConfig = resolveFirebaseConfig();
export const FIREBASE_PROJECT_ID = resolvedFirebaseConfig.projectId;
const app = initializeApp(resolvedFirebaseConfig);
export const db = resolvedFirebaseConfig.firestoreDatabaseId
  ? getFirestore(app, resolvedFirebaseConfig.firestoreDatabaseId)
  : getFirestore(app);
export const auth = getAuth(app);

let pendingAuthError: string | null = null;
const authInitPromise: Promise<void> =
  typeof window !== 'undefined'
    ? (async () => {
        try {
          await setPersistence(auth, browserLocalPersistence);
        } catch {
          // Ignore persistence errors in restricted browser contexts.
        }
        try {
          await getRedirectResult(auth);
        } catch (err) {
          pendingAuthError = formatFirebaseAuthError(err);
        }
      })()
    : Promise.resolve();

export async function consumePendingAuthError(): Promise<string | null> {
  await authInitPromise;
  const msg = pendingAuthError;
  pendingAuthError = null;
  return msg;
}

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const rawMessage = error instanceof Error ? error.message : String(error || '');
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';

  if (code === 'auth/unauthorized-domain' || rawMessage.includes('unauthorized-domain')) {
    return `Domain "${host}" is not authorized in Firebase Authentication. Add "${host}" in Firebase Console -> Authentication -> Settings -> Authorized domains.`;
  }
  if (code === 'auth/popup-blocked') {
    return 'Google sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google sign-in was cancelled before completing.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Google Sign-In is not enabled in Firebase Authentication -> Sign-in method.';
  }
  if (code === 'auth/invalid-api-key') {
    return 'Firebase API key is invalid or does not match the configured Firebase project.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error contacting Google sign-in services. Check your connection and try again.';
  }
  return rawMessage || 'Google Sign-In failed. Please try again.';
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export function subscribeToAuth(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogle(): Promise<User | null> {
  await authInitPromise;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    const isTopLevelWindow =
      typeof window !== 'undefined' && window.self === window.top;
    if (code === 'auth/popup-blocked' && isTopLevelWindow) {
      await signInWithRedirect(auth, provider);
      return null;
    }
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

function sanitizeFirestoreId(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `clarivo-${Date.now()}`;
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

export async function getFirebaseAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) return {};
  try {
    const token = await user.getIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

const ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS =
  readClientEnv('VITE_ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS') === 'true';

export function isFirestoreAssumptionsConstraintsEnabled(): boolean {
  return ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS;
}

function sanitizeBriefForFirestore(brief: AnalysisBrief): AnalysisBrief {
  const sanitized: AnalysisBrief = {
    projectTitle: brief.projectTitle.slice(0, 200) || 'Untitled Brief',
    clientName: brief.clientName.slice(0, 200) || 'Client',
    executiveSummary: brief.executiveSummary.slice(0, 8000) || 'Summary pending.',
    projectObjectives: (brief.projectObjectives || []).slice(0, 50),
    targetUsers: (brief.targetUsers.length > 0 ? brief.targetUsers : ['End Users']).slice(0, 50),
    inScope: (brief.inScope.length > 0 ? brief.inScope : ['Core MVP']).slice(0, 80),
    outOfScope: (brief.outOfScope || []).slice(0, 80),
    readinessIndex: Math.max(0, Math.min(100, Math.round(brief.readinessIndex))),
    readinessVerdict: brief.readinessVerdict.slice(0, 120) || 'Discovery Required',
    readinessRationale: brief.readinessRationale.slice(0, 3000) || 'Pending review.',
    readinessBreakdown: {
      clarity: Math.max(0, Math.min(100, Math.round(brief.readinessBreakdown.clarity))),
      completeness: Math.max(
        0,
        Math.min(100, Math.round(brief.readinessBreakdown.completeness))
      ),
      feasibility: Math.max(
        0,
        Math.min(100, Math.round(brief.readinessBreakdown.feasibility))
      ),
      alignment: Math.max(0, Math.min(100, Math.round(brief.readinessBreakdown.alignment))),
    },
    confirmedRequirements: brief.confirmedRequirements.slice(0, 100),
    ambiguousRequirements: brief.ambiguousRequirements.slice(0, 100),
    missingRequirements: brief.missingRequirements.slice(0, 100),
    prioritisedQuestions: brief.prioritisedQuestions.slice(0, 100),
    functionalDeliverables: brief.functionalDeliverables.slice(0, 100),
    riskRadar: brief.riskRadar.slice(0, 8),
    scopeRisks: brief.scopeRisks.slice(0, 100),
    conflicts: (brief.conflicts || []).slice(0, 50),
    changeProposals: (brief.changeProposals || []).slice(0, 50),
    dependencies: (brief.dependencies || []).slice(0, 100),
    testCases: (brief.testCases || []).slice(0, 120),
    documents: (brief.documents || []).slice(0, 20),
    suggestions: (brief.suggestions || []).slice(0, 30),
    ...(ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS &&
    brief.assumptions &&
    brief.assumptions.length > 0
      ? { assumptions: brief.assumptions.slice(0, 60) }
      : {}),
    ...(ENABLE_FIRESTORE_ASSUMPTIONS_CONSTRAINTS &&
    brief.constraints &&
    brief.constraints.length > 0
      ? { constraints: brief.constraints.slice(0, 60) }
      : {}),
  };
  return stripUndefinedDeep(sanitized);
}

function timestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.length > 0) {
    return val;
  }
  return new Date().toISOString();
}

export async function fetchUserProjectsFromFirestore(
  uid: string
): Promise<ClarivoProject[]> {
  const collectionPath = `users/${uid}/projects`;
  try {
    const q = query(
      collection(db, collectionPath),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(50)
    );
    const snapshot = await getDocs(q);
    const loaded: ClarivoProject[] = [];
    snapshot.forEach((docSnap) => {
      const data = docSnap.data();
      const validatedBrief = validateAnalysisBrief(data.brief);
      if (validatedBrief.success) {
        const rawInput = typeof data.rawInput === 'string' ? data.rawInput : '';
        loaded.push({
          id: typeof data.id === 'string' ? data.id : docSnap.id,
          rawInput,
          createdAt: timestampToIso(data.createdAt),
          updatedAt: timestampToIso(data.updatedAt),
          brief: hydrateLegacyBriefMetadata(validatedBrief.data, rawInput),
        });
      }
    });
    return loaded;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionPath);
  }
}

export async function saveProjectToFirestore(
  uid: string,
  project: ClarivoProject,
  mode: 'create' | 'update'
): Promise<void> {
  const safeId = sanitizeFirestoreId(project.id);
  const docPath = `users/${uid}/projects/${safeId}`;
  const docRef = doc(db, 'users', uid, 'projects', safeId);
  const cleanBrief = sanitizeBriefForFirestore(project.brief);

  try {
    if (mode === 'create') {
      await setDoc(docRef, {
        id: safeId,
        ownerId: uid,
        projectTitle: cleanBrief.projectTitle,
        clientName: cleanBrief.clientName,
        rawInput: project.rawInput.slice(0, 50000),
        readinessIndex: cleanBrief.readinessIndex,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        brief: cleanBrief,
      });
    } else {
      await updateDoc(docRef, {
        projectTitle: cleanBrief.projectTitle,
        clientName: cleanBrief.clientName,
        rawInput: project.rawInput.slice(0, 50000),
        readinessIndex: cleanBrief.readinessIndex,
        updatedAt: serverTimestamp(),
        brief: cleanBrief,
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      mode === 'create' ? OperationType.CREATE : OperationType.UPDATE,
      docPath
    );
  }
}

export async function deleteProjectFromFirestore(
  uid: string,
  projectId: string
): Promise<void> {
  const safeId = sanitizeFirestoreId(projectId);
  const docPath = `users/${uid}/projects/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'projects', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
