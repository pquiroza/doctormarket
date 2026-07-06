import { Router } from "express";
import { firebaseAdminEnabled, getFirebaseAuth } from "../lib/firebaseAdmin.js";
import { requirePermission, ROLE_DEFINITIONS } from "../lib/roles.js";
import { clearDashboardCache } from "./dashboard.js";

export const profileRouter = Router();

async function ensureFirebaseAuthUser(payload = {}) {
  if (!firebaseAdminEnabled) {
    const error = new Error("Firebase Admin no está configurado para crear usuarios.");
    error.status = 503;
    throw error;
  }

  const email = String(payload.email || "").trim().toLowerCase();
  const password = String(payload.password || "");

  if (!email) {
    const error = new Error("Email es obligatorio para crear el usuario.");
    error.status = 400;
    throw error;
  }

  if (!password || password.length < 6) {
    const error = new Error("La contraseña temporal debe tener al menos 6 caracteres.");
    error.status = 400;
    throw error;
  }

  const auth = getFirebaseAuth();
  const displayName = String(payload.name || email).trim();

  try {
    return await auth.createUser({
      email,
      password,
      displayName,
      disabled: payload.status === "disabled"
    });
  } catch (error) {
    if (error.code === "auth/email-already-exists") {
      const existing = await auth.getUserByEmail(email);
      await auth.updateUser(existing.uid, {
        password,
        displayName,
        disabled: payload.status === "disabled"
      });
      return existing;
    }

    error.status = error.code?.startsWith?.("auth/") ? 400 : 500;
    throw error;
  }
}

async function syncFirebaseAuthUser(uid, payload = {}) {
  if (!firebaseAdminEnabled || !uid) return;
  const auth = getFirebaseAuth();
  const updates = {
    email: String(payload.email || "").trim().toLowerCase(),
    displayName: String(payload.name || payload.email || "").trim(),
    disabled: payload.status === "disabled"
  };

  try {
    await auth.updateUser(uid, updates);
  } catch (error) {
    if (error.code !== "auth/user-not-found") throw error;
  }
}


profileRouter.use(requirePermission("profiles:manage"));

profileRouter.get("/roles", (_req, res) => {
  res.json(Object.entries(ROLE_DEFINITIONS).map(([key, value]) => ({ key, ...value })));
});

profileRouter.get("/", async (req, res) => {
  res.json(await req.app.locals.store.getUserProfiles());
});

profileRouter.post("/", async (req, res) => {
  try {
    const authUser = await ensureFirebaseAuthUser(req.body);
    const { password: _password, ...profilePayload } = req.body;
    const profile = await req.app.locals.store.upsertUserProfile({
      ...profilePayload,
      uid: authUser.uid,
      email: authUser.email || profilePayload.email
    }, req.user);

    clearDashboardCache();
    res.status(201).json({ ...profile, authCreated: true });
  } catch (error) {
    res.status(error.status || 500).json({
      message: error.message || "No pudimos crear el usuario en Firebase.",
      code: error.code || "profile/create-error"
    });
  }
});

profileRouter.put("/:id", async (req, res) => {
  try {
    await syncFirebaseAuthUser(req.params.id, req.body);
    const { password: _password, ...profilePayload } = req.body;
    const profile = await req.app.locals.store.upsertUserProfile({ ...profilePayload, uid: req.params.id }, req.user);
    clearDashboardCache();
    res.json(profile);
  } catch (error) {
    res.status(error.status || 500).json({
      message: error.message || "No pudimos guardar el perfil.",
      code: error.code || "profile/update-error"
    });
  }
});

profileRouter.delete("/:id", async (req, res) => {
  try {
    const deleted = await req.app.locals.store.deleteUserProfile(req.params.id, req.user);
    if (!deleted) return res.status(404).json({ message: "Perfil no encontrado." });

    if (firebaseAdminEnabled) {
      try {
        await getFirebaseAuth().deleteUser(req.params.id);
      } catch (error) {
        if (error.code !== "auth/user-not-found") throw error;
      }
    }

    clearDashboardCache();
    res.status(204).end();
  } catch (error) {
    res.status(error.status || 500).json({
      message: error.message || "No pudimos eliminar el usuario.",
      code: error.code || "profile/delete-error"
    });
  }
});
