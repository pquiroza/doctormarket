import { Router } from "express";
import { Campaign } from "../models/Campaign.js";
import { Recommendation } from "../models/Recommendation.js";

function getAccountIds(req) {
  const raw = req.query.accountIds || "";
  return String(raw).split(",").map((id) => id.trim()).filter(Boolean);
}

function getAppIds(req) {
  const raw = req.query.appIds || "";
  return String(raw).split(",").map((id) => id.trim()).filter(Boolean);
}

function getDateRange(req) {
  return { since: req.query.since, until: req.query.until };
}

export const reportRouter = Router();

reportRouter.get("/summary", async (_req, res) => {
  if (_req.app.locals.store) {
    return res.json(await _req.app.locals.store.getSummary({ accountIds: getAccountIds(_req), appIds: getAppIds(_req), ...getDateRange(_req), user: _req.user }));
  }

  const campaigns = await Campaign.find();
  const recommendations = await Recommendation.find();

  const totals = campaigns.reduce(
    (acc, campaign) => {
      acc.spend += campaign.metrics.spend;
      acc.leads += campaign.metrics.leads;
      acc.revenue += campaign.metrics.revenue;
      acc.clicks += campaign.metrics.clicks;
      return acc;
    },
    { spend: 0, leads: 0, revenue: 0, clicks: 0 }
  );

  const byPlatform = campaigns.reduce((acc, campaign) => {
    acc[campaign.platform] ||= { spend: 0, leads: 0, cpl: 0 };
    acc[campaign.platform].spend += campaign.metrics.spend;
    acc[campaign.platform].leads += campaign.metrics.leads;
    acc[campaign.platform].cpl = Math.round(acc[campaign.platform].spend / Math.max(acc[campaign.platform].leads, 1));
    return acc;
  }, {});

  res.json({
    totals: {
      ...totals,
      cpl: Math.round(totals.spend / Math.max(totals.leads, 1)),
      roas: Number((totals.revenue / Math.max(totals.spend, 1)).toFixed(2))
    },
    byPlatform: Object.entries(byPlatform).map(([platform, values]) => ({ platform, ...values })),
    pendingRecommendations: recommendations.filter((item) => item.status === "pending").length,
    approvedRecommendations: recommendations.filter((item) => item.status === "approved").length,
    executedRecommendations: recommendations.filter((item) => item.status === "executed").length
  });
});
