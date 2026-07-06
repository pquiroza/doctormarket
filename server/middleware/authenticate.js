import { firebaseAdminEnabled, verifyFirebaseIdToken } from "../lib/firebaseAdmin.js";

function isSessionActive(profile = {}) {
  if (!profile.activeSessionId || !profile.activeSessionExpiresAt) return false;
  return new Date(profile.activeSessionExpiresAt).getTime() > Date.now();
}


export async function requireAuth(req, res, next) {
  const header = req.get("authorization") || "";
  const [, token] = header.match(/^Bearer (.+)$/) || [];

  console.log("[AUTH] url:", req.originalUrl);
  console.log("[AUTH] header presente:", Boolean(header));
  console.log("[AUTH] token presente:", Boolean(token));
  console.log("[AUTH] firebaseAdminEnabled:", firebaseAdminEnabled);
  console.log("[AUTH] token preview:", token ? `${token.slice(0, 12)}...` : null);

  if (!token) {
    return res.status(401).json({
      message: "No autenticado",
      code: "NO_AUTH_TOKEN"
    });
  }

  if (!firebaseAdminEnabled && token === "demo-session-token") {
    console.log("[AUTH] demo token OK");

    req.user = {
      uid: "usr-marketing-lead",
      email: "demo@empresa.com",
      name: "Equipo Marketing",
      role: "Marketing Lead"
    };

    return next();
  }

  try {
    const decodedToken = await verifyFirebaseIdToken(token);

    console.log("[AUTH] firebase token OK:", {
      uid: decodedToken.uid,
      email: decodedToken.email
    });

    const profile = await req.app.locals.store.getOrCreateUserProfile({
      uid: decodedToken.uid,
      email: decodedToken.email,
      name: decodedToken.name || decodedToken.email
    });

    if (profile.status === "disabled") {
      return res.status(403).json({
        message: "Tu perfil está deshabilitado.",
        code: "PROFILE_DISABLED"
      });
    }

    const requestSessionId = req.get("x-session-id") || "";
    if (isSessionActive(profile) && profile.activeSessionId !== requestSessionId) {
      return res.status(409).json({
        message: "Esta cuenta está activa en otra sesión. Vuelve a iniciar sesión cuando la sesión anterior esté cerrada.",
        code: "SESSION_ACTIVE_ELSEWHERE"
      });
    }

    req.user = {
      uid: profile.uid,
      email: profile.email,
      name: profile.name,
      role: profile.role,
      roleLabel: profile.roleLabel,
      companyId: profile.companyId || "",
      companyIds: profile.companyIds || [],
      companyNames: profile.companyNames || [],
      permissions: profile.permissions
    };

    return next();
  } catch (error) {
    console.error("[AUTH] firebase token ERROR:", {
      message: error.message,
      code: error.code
    });

    const expired = error.code === "auth/id-token-expired";

    return res.status(401).json({
      message: expired
        ? "Sesión expirada. Renueva el token o vuelve a iniciar sesión."
        : "Sesión inválida o expirada",
      code: error.code || "AUTH_FAILED"
    });
  }
}