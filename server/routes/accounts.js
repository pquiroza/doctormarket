import { Router } from "express";
import { getAdAccount, getMetaAdsConfigFromAccount, getMetaAdsSnapshot, MetaAdsError } from "../services/meta/metaAdsClient.js";
import { requirePermission } from "../lib/roles.js";
import { clearDashboardCache } from "./dashboard.js";
export const accountRouter = Router();

accountRouter.use(requirePermission("accounts:manage"));
function tokenPreview(token) {
  if (!token) return undefined;
  const clean = String(token).trim();
  if (!clean) return undefined;
  return clean.length <= 8 ? "••••" : "••••" + clean.slice(-4);
}

function redact(account) {
  const value = typeof account.toObject === "function" ? account.toObject() : account;
  const { accessToken, googleCredentials, ...safe } = value;
  return safe;
}

function payloadFromBody(body, user, existing = {}) {
  const payload = {
    provider: body.provider,
    name: body.name,
    accountId: body.accountId,
    companyId: body.companyId || existing.companyId || "",
    businessId: body.provider === "Meta Ads" ? body.businessId || "" : "",
    managerCustomerId: body.provider === "Google Ads" ? body.managerCustomerId || "" : "",
    currency: body.currency || "",
    timezone: body.timezone || "",
    status: body.status || "active",
    notes: body.notes || "",
    updatedBy: user?.email || user?.uid || "unknown"
  };

  if (body.provider === "Meta Ads") {
    if (body.accessToken) {
      payload.accessToken = body.accessToken;
      payload.tokenPreview = tokenPreview(body.accessToken);
    } else if (existing.tokenPreview) {
      payload.tokenPreview = existing.tokenPreview;
    }
  }

  if (body.provider === "Google Ads") {
    const googleCredentials = {
      developerToken: body.developerToken || undefined,
      clientId: body.clientId || undefined,
      clientSecret: body.clientSecret || undefined,
      refreshToken: body.refreshToken || undefined
    };
    const hasGoogleCredential = Object.values(googleCredentials).some(Boolean);
    if (hasGoogleCredential) {
      payload.googleCredentials = googleCredentials;
      payload.googleCredentialPreview = tokenPreview(body.refreshToken || body.developerToken || body.clientId);
    } else if (existing.googleCredentialPreview) {
      payload.googleCredentialPreview = existing.googleCredentialPreview;
    }
  }

  return payload;
}

function validatePayload(payload) {
  if (!["Meta Ads", "Google Ads"].includes(payload.provider)) {
    return "Selecciona un proveedor válido.";
  }

  if (!payload.name || !payload.accountId) {
    return payload.provider === "Google Ads" ? "Nombre y Customer ID son obligatorios." : "Nombre y Account ID son obligatorios.";
  }

  return null;
}

accountRouter.get("/", async (req, res) => {
  return res.json(await req.app.locals.store.getAccounts({ user: req.user }));
});

accountRouter.post("/", async (req, res) => {
  const payload = payloadFromBody(req.body, req.user);
  payload.createdBy = req.user?.email || req.user?.uid || "unknown";

  const validationError = validatePayload(payload);
  if (validationError) {
    return res.status(400).json({ message: validationError });
  }

  try {
    const account = await req.app.locals.store.createAccount(payload, req.user);
    clearDashboardCache();
    res.status(201).json(account);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    throw error;
  }
});

accountRouter.post("/:id/test", async (req, res) => {
  try {
    const rows = await req.app.locals.store.getAccountsByIds([req.params.id], req.user);
    const account = rows[0];

    if (!account) return res.status(404).json({ message: "Cuenta no encontrada o sin acceso." });

    if (account.provider === "Meta Ads") {
      const config = getMetaAdsConfigFromAccount(account);
      const metaAccount = await getAdAccount(config);
      const snapshot = await getMetaAdsSnapshot({ config });

      return res.json({
        ok: true,
        provider: account.provider,
        account: {
          id: metaAccount.account_id || config.adAccountId,
          name: metaAccount.name || account.name,
          status: metaAccount.account_status,
          currency: metaAccount.currency,
          timezone: metaAccount.timezone_name,
          business: metaAccount.business?.name || null
        },
        counts: {
          campaigns: snapshot.campaigns.length,
          adsets: snapshot.adsets.length,
          ads: snapshot.ads.length,
          insightRows: snapshot.insights.length,
          leadForms: snapshot.leadForms.length
        },
        message: snapshot.campaigns.length
          ? "Meta conectó correctamente y devolvió campañas."
          : "Meta conectó correctamente, pero no devolvió campañas ACTIVE/PAUSED para esta cuenta."
      });
    }

    return res.json({
      ok: true,
      provider: account.provider,
      message: "Cuenta registrada. La prueba detallada está implementada primero para Meta Ads."
    });
  } catch (error) {
    if (error instanceof MetaAdsError) {
      return res.status(error.status || 502).json({
        ok: false,
        message: error.message,
        code: error.code,
        type: error.type,
        fbtraceId: error.fbtraceId
      });
    }

    return res.status(error.status || 500).json({
      ok: false,
      message: error.message || "No pudimos probar la conexión."
    });
  }
});

accountRouter.put("/:id", async (req, res) => {
  const payload = payloadFromBody(req.body, req.user);
  const validationError = validatePayload(payload);
  if (validationError) return res.status(400).json({ message: validationError });

  try {
    const account = await req.app.locals.store.updateAccount(req.params.id, payload, req.user);
    if (!account) return res.status(404).json({ message: "Cuenta no encontrada." });
    clearDashboardCache();
    res.json(account);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    throw error;
  }
});

accountRouter.delete("/:id", async (req, res) => {
  try {
    const deleted = await req.app.locals.store.deleteAccount(req.params.id, req.user);
    if (!deleted) return res.status(404).json({ message: "Cuenta no encontrada." });
    clearDashboardCache();
    res.status(204).end();
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    throw error;
  }
});
