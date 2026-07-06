export const ROLE_DEFINITIONS = {
  admin: {
    label: "Administrador",
    permissions: ["dashboard:view", "campaigns:sync", "agents:run", "ai:analyze", "accounts:manage", "profiles:manage", "recommendations:review", "actions:execute", "audit:view"]
  },
  marketing_lead: {
    label: "Marketing Lead",
    permissions: ["dashboard:view", "campaigns:sync", "agents:run", "ai:analyze", "accounts:manage", "recommendations:review", "actions:execute", "audit:view"]
  },
  agency_viewer: {
    label: "Agencia / Lectura",
    permissions: ["dashboard:view", "audit:view"]
  }
};

export function getRoleDefinition(role = "agency_viewer") {
  return ROLE_DEFINITIONS[role] || ROLE_DEFINITIONS.agency_viewer;
}

export function getAdminEmails() {
  return (process.env.ADMIN_EMAILS || "pedro.quiroz@gmail.com")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

export function getDefaultRoleForEmail(email) {
  return getAdminEmails().includes(String(email || "").toLowerCase()) ? "admin" : "agency_viewer";
}

export function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user?.permissions?.includes(permission)) {
      return res.status(403).json({ message: "No tienes permisos para esta acción." });
    }
    next();
  };
}
