import { Router } from "express";
import { requirePermission } from "../lib/roles.js";

export const chatRouter = Router();

function compactCampaign(campaign) {
  return {
    name: campaign.name,
    platform: campaign.platform,
    account: campaign.sourceAccountName,
    status: campaign.status,
    objective: campaign.objective,
    budget: campaign.budget,
    metrics: campaign.metrics,
    daily: (campaign.history || []).slice(-14)
  };
}

function compactRecommendation(item) {
  return {
    agent: item.agentName || item.agentKey,
    title: item.title,
    status: item.status,
    severity: item.severity,
    rationale: item.rationale,
    expectedImpact: item.expectedImpact,
    action: item.action
  };
}

function getAccountIds(body = {}) {
  const raw = body.accountIds || [];
  return Array.isArray(raw) ? raw.filter(Boolean) : String(raw).split(",").map((id) => id.trim()).filter(Boolean);
}

function getAppIds(body = {}) {
  const raw = body.appIds || [];
  return Array.isArray(raw) ? raw.filter(Boolean) : String(raw).split(",").map((id) => id.trim()).filter(Boolean);
}

function getDateRange(body = {}) {
  return { since: body.since, until: body.until };
}

function fallbackAnswer(message, context) {
  const totals = context.summary?.totals || {};
  const campaignCount = context.campaigns.length;
  const pending = context.recommendations.filter((item) => item.status === "pending").length;

  if (!campaignCount) {
    return "No veo campanas reales sincronizadas para el rango seleccionado. Primero sincroniza la cuenta conectada o revisa que Meta Ads devuelva campanas con permisos ads_read. Cuando existan datos, puedo ayudarte a priorizar CPL, gasto, leads y oportunidades por dia.";
  }

  const topCampaign = [...context.campaigns].sort((a, b) => (b.metrics?.spend || 0) - (a.metrics?.spend || 0))[0];
  return [
    "Con el contexto actual veo " + campaignCount + " campana(s) en el rango " + context.dateRange.since + " a " + context.dateRange.until + ".",
    "La inversion total es " + Math.round(totals.spend || 0) + ", leads " + (totals.leads || 0) + " y CPL promedio " + Math.round(totals.cpl || 0) + ".",
    topCampaign ? "La campana con mayor inversion es " + topCampaign.name + " con CPL " + Math.round(topCampaign.metrics?.cpl || 0) + "." : "",
    pending ? "Hay " + pending + " recomendacion(es) pendientes para revisar antes de ejecutar cambios." : "No hay recomendaciones pendientes bajo las reglas actuales.",
    "Pregunta por una campana especifica, por CPL, gasto diario o recomendaciones accionables y te respondo con ese foco."
  ].filter(Boolean).join(" ");
}

function extractOutputText(payload) {
  if (payload.output_text) return payload.output_text;
  const parts = [];
  for (const item of payload.output || []) {
    for (const content of item.content || []) {
      if (content.type === "output_text" && content.text) parts.push(content.text);
    }
  }
  return parts.join("\\n").trim();
}

async function callOpenAI({ message, history, context }) {
  if (!process.env.OPENAI_API_KEY) return null;

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + process.env.OPENAI_API_KEY
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-5-mini",
      instructions: "Eres el copiloto de marketing de DoctorMarket. Responde en espanol, con criterio tactico, usando solo el contexto entregado. No inventes campanas ni metricas. Si faltan datos, dilo claramente. Prioriza acciones concretas y riesgos de performance.",
      input: [
        {
          role: "developer",
          content: [{ type: "input_text", text: "Contexto de campanas y performance: " + JSON.stringify(context) }]
        },
        ...history.slice(-8).map((item) => ({
          role: item.role === "assistant" ? "assistant" : "user",
          content: [{ type: "input_text", text: item.content }]
        })),
        {
          role: "user",
          content: [{ type: "input_text", text: message }]
        }
      ]
    })
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error("OpenAI chat failed", payload.error || payload);
    return null;
  }

  return extractOutputText(payload) || null;
}

chatRouter.post("/campaigns", requirePermission("ai:analyze"), async (req, res) => {
  const message = String(req.body?.message || "").trim();
  const history = Array.isArray(req.body?.history) ? req.body.history : [];

  if (!message) {
    return res.status(400).json({ message: "Escribe una pregunta para el chat." });
  }

  const accountIds = getAccountIds(req.body);
  const appIds = getAppIds(req.body);
  const dateRange = getDateRange(req.body);
  const [summary, campaigns, recommendations, accounts] = await Promise.all([
    req.app.locals.store.getSummary({ accountIds, appIds, ...dateRange, user: req.user }),
    req.app.locals.store.getCampaigns({ accountIds, appIds, ...dateRange, user: req.user }),
    req.app.locals.store.getRecommendations({ accountIds, appIds, ...dateRange, user: req.user }),
    req.app.locals.store.getAccounts({ user: req.user })
  ]);

  const selected = new Set(accountIds);
  const context = {
    dateRange,
    user: { email: req.user?.email, role: req.user?.roleLabel || req.user?.role },
    accounts: accounts
      .filter((account) => !selected.size || selected.has(account._id))
      .map((account) => ({ name: account.name, provider: account.provider, accountId: account.accountId, status: account.status, apps: account.apps || [] })),
    selectedApps: appIds,
    summary,
    campaigns: campaigns.map(compactCampaign),
    recommendations: recommendations.slice(0, 20).map(compactRecommendation)
  };

  const answer = await callOpenAI({ message, history, context }) || fallbackAnswer(message, context);
  res.json({ answer, source: process.env.OPENAI_API_KEY ? "openai_or_fallback" : "fallback", context: { campaigns: campaigns.length, recommendations: recommendations.length } });
});
