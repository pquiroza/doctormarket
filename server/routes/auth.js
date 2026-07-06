import { randomUUID } from "node:crypto";
import { Router } from "express";
import { firebaseAdminEnabled, verifyFirebaseIdToken } from "../lib/firebaseAdmin.js";
import { createFirestoreStore } from "../data/firestoreStore.js";

export const authRouter = Router();

function isSessionActive(profile = {}) {
  if (!profile.activeSessionId || !profile.activeSessionExpiresAt) return false;
  return new Date(profile.activeSessionExpiresAt).getTime() > Date.now();
}

function getSessionTtlMs() {
  const hours = Number(process.env.SESSION_TTL_HOURS || 12);
  return Math.max(hours, 1) * 60 * 60 * 1000;
}


const demoUser = {
  id: "usr-marketing-lead",
  name: "Equipo Marketing",
  email: "demo@empresa.com",
  role: "Marketing Lead",
  permissions: ["campaigns:read", "recommendations:review", "actions:execute"]
};

authRouter.post("/login", (req, res) => {
  const { email, password } = req.body;

  if (email !== demoUser.email || password !== "demo2026") {
    return res.status(401).json({ message: "Credenciales inválidas" });
  }

  res.json({
    user: demoUser,
    token: "demo-session-token"
  });
});

authRouter.post("/session", async (req, res) => {
  const { idToken, sessionId: incomingSessionId } = req.body;

  if (!firebaseAdminEnabled) {
    return res.status(503).json({ message: "Firebase Admin no está configurado en el backend" });
  }

  if (!idToken) {
    return res.status(400).json({ message: "Falta idToken" });
  }

  try {
    const decodedToken = await verifyFirebaseIdToken(idToken);
    const store = req.app.locals.store || createFirestoreStore();
    const profile = await store.getOrCreateUserProfile({
      uid: decodedToken.uid,
      email: decodedToken.email,
      name: decodedToken.name || decodedToken.email || "Usuario"
    });

    if (profile.status === "disabled") {
      return res.status(403).json({ message: "Tu perfil está deshabilitado." });
    }

    const hasActiveOtherSession = isSessionActive(profile) && profile.activeSessionId !== incomingSessionId;
    if (hasActiveOtherSession) {
      return res.status(409).json({
        message: "Esta cuenta ya tiene una sesión activa. Cierra la sesión anterior antes de ingresar nuevamente.",
        code: "SESSION_ALREADY_ACTIVE"
      });
    }

    const sessionId = incomingSessionId || randomUUID();
    const session = await store.startUserSession(profile.uid, sessionId, getSessionTtlMs());

    res.json({
      token: idToken,
      sessionId,
      sessionExpiresAt: session?.expiresAt,
      user: {
        id: profile.uid,
        name: profile.name,
        email: profile.email,
        role: profile.roleLabel,
        roleKey: profile.role,
        companyId: profile.companyId || "",
        companyIds: profile.companyIds || [],
        companyNames: profile.companyNames || [],
        permissions: profile.permissions
      }
    });
  } catch (error) {
    console.error("Failed to refresh Firebase session", error);
    const isAuthError = error.code?.startsWith?.("auth/");
    res.status(isAuthError ? 401 : 500).json({
      message: isAuthError ? "Token Firebase inválido" : "No pudimos leer el perfil en Firestore",
      code: error.code || "session/profile-error"
    });
  }
});

authRouter.post("/logout", async (req, res) => {
  const header = req.get("authorization") || "";
  const [, token] = header.match(/^Bearer (.+)$/) || [];
  const sessionId = req.get("x-session-id") || req.body?.sessionId || "";

  if (!token || !firebaseAdminEnabled) {
    return res.status(204).end();
  }

  try {
    const decodedToken = await verifyFirebaseIdToken(token);
    const store = req.app.locals.store || createFirestoreStore();
    await store.clearUserSession(decodedToken.uid, sessionId);
  } catch (error) {
    console.warn("Failed to clear Firebase session", error.code || error.message);
  }

  res.status(204).end();
});
