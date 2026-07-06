import { applicationDefault, cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const firebaseProjectId = process.env.FIREBASE_PROJECT_ID || "doctormarket-b5b3d";
const firestoreDatabaseId = process.env.FIRESTORE_DATABASE_ID || "(default)";

const hasServiceAccountEnv = Boolean(
  firebaseProjectId &&
  process.env.FIREBASE_CLIENT_EMAIL &&
  process.env.FIREBASE_PRIVATE_KEY
);

const hasApplicationDefaultCredentials = Boolean(firebaseProjectId);

let firestoreDb;

export const firebaseAdminEnabled = Boolean(firebaseProjectId);

function getCredential() {
  if (hasServiceAccountEnv) {
    console.log("[FIREBASE_ADMIN] Using service account credentials");

    return cert({
      projectId: firebaseProjectId,
      clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
      privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n")
    });
  }

  console.log("[FIREBASE_ADMIN] Using application default credentials");

  return applicationDefault();
}

export function getFirebaseAuth() {
  if (!firebaseAdminEnabled) {
    return null;
  }

  if (!getApps().length) {
    const credential = getCredential();

    console.log("[FIREBASE_ADMIN_INIT]", {
      firebaseProjectId
    });

    initializeApp({
      credential,
      projectId: firebaseProjectId
    });
  }

  return getAuth();
}

export async function verifyFirebaseIdToken(idToken) {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error("Firebase Admin is not configured");
  }

  return auth.verifyIdToken(idToken);
}

export function getFirebaseDb() {
  if (!firebaseAdminEnabled) {
    return null;
  }

  const app = getApps()[0] || initializeApp({
    credential: getCredential(),
    projectId: firebaseProjectId
  });

  if (!firestoreDb) {
    console.log("[FIRESTORE_INIT]", {
      firebaseProjectId,
      firestoreDatabaseId
    });

    firestoreDb =
      firestoreDatabaseId && firestoreDatabaseId !== "(default)"
        ? getFirestore(app, firestoreDatabaseId)
        : getFirestore(app);

    firestoreDb.settings({ ignoreUndefinedProperties: true });
  }

  return firestoreDb;
}
