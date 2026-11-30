import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

// -----------------------------------------------------------------------------
// Shared Validation Constants (kept in sync with firebase-blueprint.json)
// -----------------------------------------------------------------------------
export const MAX_NAME_LENGTH = 60;
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_PREVIEW_LENGTH = 200;
export const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

// Owner email used to recognize Zablon's admin inbox in Firestore rules.
export const OWNER_ADMIN_EMAIL = 'kirimisavlon@gmail.com';

// -----------------------------------------------------------------------------
// Initialize Firebase App, Auth, and Cloud Firestore
// -----------------------------------------------------------------------------
const app = initializeApp(firebaseConfig);

// Connect to the specific Firestore database ID provisioned for this app.
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

// -----------------------------------------------------------------------------
// Startup Connection Check
// Pings Firestore once when the app boots so we notice offline config issues early.
// -----------------------------------------------------------------------------
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Could not reach Firestore. Please check your Firebase configuration.');
    }
  }
}
void testConnection();

// -----------------------------------------------------------------------------
// Structured Firestore Error Handler
// Catches permission or database errors and includes helpful context for debugging.
// -----------------------------------------------------------------------------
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
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}
