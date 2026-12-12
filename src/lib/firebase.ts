import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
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
import firebaseConfig from '../../firebase-applet-config.json';
import { hydrateLegacyBriefMetadata } from './evidence.ts';
import { validateAnalysisBrief } from './validation.ts';
import type { AnalysisBrief, ClarivoProject } from '../types/clarivo.ts';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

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

void testConnection();

export function subscribeToAuth(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  return result.user;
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
