import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, signInWithEmailAndPassword, signOut } from "firebase/auth";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyBirhU6wOd-ugi9Kcd8Ugb3H7hXD0Siir8",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "doctormarket-b5b3d.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "doctormarket-b5b3d",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:130374467108:web:24d7623eb30f9e1a4e22b1",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "doctormarket-b5b3d.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "130374467108",
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || "G-M2GZC96P4R"
};

export const firebaseClientEnabled = Boolean(
  firebaseConfig.apiKey &&
  firebaseConfig.authDomain &&
  firebaseConfig.projectId &&
  firebaseConfig.appId
);

const firebaseApp = firebaseClientEnabled ? (getApps().length ? getApp() : initializeApp(firebaseConfig)) : null;
const firebaseAuth = firebaseApp ? getAuth(firebaseApp) : null;

export async function signInWithFirebase(email, password) {
  if (!firebaseAuth) {
    throw new Error("Firebase client is not configured");
  }

  const credential = await signInWithEmailAndPassword(firebaseAuth, email, password);
  const idToken = await credential.user.getIdToken();
  return { idToken, firebaseUser: credential.user };
}

export async function signOutFromFirebase() {
  if (firebaseAuth) {
    await signOut(firebaseAuth);
  }
}
