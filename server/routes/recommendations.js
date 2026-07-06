import { Router } from "express";
import { AuditLog } from "../models/AuditLog.js";
import { Recommendation } from "../models/Recommendation.js";
import { executePlatformAction } from "../services/adapters.js";
import { analyzeCampaigns } from "../services/agentEngine.js";
import { requirePermission } from "../lib/roles.js";
import { clearDashboardCache } from "./dashboard.js";

function getAccountIds(req) {
  const raw = req.query.accountIds || req.body?.accountIds || "";
  return Array.isArray(raw) ? raw : String(raw).split(",").map((id) => id.trim()).filter(Boolean);
}

function getAppIds(req) {
  const raw = req.query.appIds || req.body?.appIds || "";
  return Array.isArray(raw) ? raw : String(raw).split(",").map((id) => id.trim()).filter(Boolean);
}

function getDateRange(req) {
  return { since: req.query.since || req.body?.since, until: req.query.until || req.body?.until };
}

export const recommendationRouter = Router();

recommendationRouter.get("/agents", async (_req, res) => {
  if (_req.app.locals.store) {
    const accountIds = getAccountIds(_req);
    const campaigns = await _req.app.locals.store.getCampaigns({ accountIds, appIds: getAppIds(_req), ...getDateRange(_req), user: _req.user });
    const analysis = analyzeCampaigns(campaigns);
    const recommendations = await _req.app.locals.store.getRecommendations({ accountIds, appIds: getAppIds(_req), user: _req.user });
    return res.json({ ...analysis, recommendations });
  }

  const campaigns = await Recommendation.find().populate("campaign");
  res.json(analyzeCampaigns(campaigns.map((item) => item.campaign).filter(Boolean)));
});

recommendationRouter.post("/analyze", requirePermission("agents:run"), async (_req, res) => {
  if (_req.app.locals.store) {
    const accountIds = getAccountIds(_req);
    const result = await _req.app.locals.store.sync({ accountIds, appIds: getAppIds(_req), ...getDateRange(_req), user: _req.user });
    const campaigns = await _req.app.locals.store.getCampaigns({ accountIds, appIds: getAppIds(_req), ...getDateRange(_req), user: _req.user });
    const analysis = analyzeCampaigns(campaigns);
    const recommendations = await _req.app.locals.store.getRecommendations({ accountIds, appIds: getAppIds(_req), user: _req.user });
    clearDashboardCache();
    await _req.app.locals.store.recordAudit({
      actor: _req.user?.email || _req.user?.uid || "unknown",
      event: "agents_analyzed",
      platform: "DoctorMarket",
      campaignName: "Analisis de agentes",
      resourceType: "agent_analysis",
      after: {
        accountIds,
        appIds: getAppIds(_req),
        range: getDateRange(_req),
        campaigns: campaigns.length,
        agents: analysis.agents?.length || 0,
        diagnostics: analysis.diagnostics?.reduce((total, item) => total + item.findings.length, 0) || 0,
        persistedRecommendations: result.generatedRecommendations,
        recommendations: recommendations.length
      }
    });
    return res.json({ ...analysis, recommendations, persistedRecommendations: result.generatedRecommendations });
  }

  res.status(501).json({ message: "Analisis de agentes solo disponible con Firestore." });
});

recommendationRouter.get("/", async (_req, res) => {
  if (_req.app.locals.store) {
    return res.json(await _req.app.locals.store.getRecommendations({ accountIds: getAccountIds(_req), appIds: getAppIds(_req), ...getDateRange(_req), user: _req.user }));
  }

  const recommendations = await Recommendation.find().populate("campaign").sort({ severity: 1, createdAt: -1 });
  res.json(recommendations);
});

recommendationRouter.patch("/:id", requirePermission("recommendations:review"), async (req, res) => {
  if (req.app.locals.store) {
    try {
      const recommendation = await req.app.locals.store.updateRecommendation(req.params.id, req.body, req.user);
      clearDashboardCache();
      return recommendation ? res.json(recommendation) : res.status(404).json({ message: "Recommendation not found" });
    } catch (error) {
      return res.status(error.status || 500).json({ message: error.message || "No pudimos modificar la recomendación." });
    }
  }

  const recommendation = await Recommendation.findByIdAndUpdate(
    req.params.id,
    { ...req.body, status: "pending", editedAt: new Date() },
    { new: true }
  ).populate("campaign");

  return recommendation ? res.json(recommendation) : res.status(404).json({ message: "Recommendation not found" });
});

recommendationRouter.patch("/:id/review", requirePermission("recommendations:review"), async (req, res) => {
  const { status, reviewedBy = "marketing@empresa.com" } = req.body;
  if (!["approved", "rejected"].includes(status)) {
    return res.status(400).json({ message: "Status must be approved or rejected" });
  }

  if (req.app.locals.store) {
    try {
      const recommendation = await req.app.locals.store.reviewRecommendation(req.params.id, status, req.user);
      clearDashboardCache();
      return recommendation ? res.json(recommendation) : res.status(404).json({ message: "Recommendation not found" });
    } catch (error) {
      return res.status(error.status || 500).json({ message: error.message || "No pudimos revisar la recomendación." });
    }
  }

  const recommendation = await Recommendation.findByIdAndUpdate(
    req.params.id,
    { status, reviewedBy, reviewedAt: new Date() },
    { new: true }
  ).populate("campaign");

  await AuditLog.create({
    actor: reviewedBy,
    event: `recommendation_${status}`,
    platform: recommendation.platform,
    campaignName: recommendation.campaign.name,
    recommendation: recommendation._id,
    after: { status }
  });

  res.json(recommendation);
});

recommendationRouter.post("/:id/execute", requirePermission("actions:execute"), async (req, res) => {
  const actor = req.user || req.body.actor || "marketing@empresa.com";

  if (req.app.locals.store) {
    try {
      const executed = await req.app.locals.store.executeRecommendation(req.params.id, actor, executePlatformAction);
      clearDashboardCache();
      return executed ? res.json(executed) : res.status(409).json({ message: "Only approved recommendations can be executed" });
    } catch (error) {
      return res.status(error.status || 500).json({ message: error.message || "No pudimos ejecutar la recomendación." });
    }
  }

  const recommendation = await Recommendation.findById(req.params.id).populate("campaign");

  if (!recommendation || recommendation.status !== "approved") {
    return res.status(409).json({ message: "Only approved recommendations can be executed" });
  }

  const result = await executePlatformAction(recommendation);
  recommendation.status = "executed";
  recommendation.executedAt = new Date();
  await recommendation.save();

  await AuditLog.create({
    actor,
    event: "recommendation_executed",
    platform: recommendation.platform,
    campaignName: recommendation.campaign.name,
    recommendation: recommendation._id,
    before: { status: "approved" },
    after: { status: "executed", providerResult: result }
  });

  res.json({ recommendation, result });
});
