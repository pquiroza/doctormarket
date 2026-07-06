import { randomUUID } from "node:crypto";
import { demoCampaigns } from "../seed.js";
import { buildRecommendations } from "../services/agentEngine.js";

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function stamp(record) {
  const now = new Date().toISOString();
  return { ...record, createdAt: now, updatedAt: now };
}

export function createMemoryStore() {
  const campaigns = demoCampaigns.map((campaign) => stamp({ ...clone(campaign), _id: randomUUID() }));
  let recommendations = buildRecommendations(campaigns, { includeIds: true }).map((item) => stamp(item));
  const audit = [];

  function populateRecommendation(recommendation) {
    return {
      ...recommendation,
      campaign: campaigns.find((campaign) => campaign._id === recommendation.campaign)
    };
  }

  return {
    async getCampaigns() {
      return clone([...campaigns].sort((a, b) => b.metrics.spend - a.metrics.spend));
    },
    async sync() {
      recommendations = buildRecommendations(campaigns, { includeIds: true }).map((item) => stamp(item));
      return { syncedCampaigns: campaigns.length, generatedRecommendations: recommendations.length };
    },
    async getRecommendations() {
      return clone(recommendations.map(populateRecommendation));
    },
    async reviewRecommendation(id, status, reviewedBy) {
      const item = recommendations.find((recommendation) => recommendation._id === id);
      if (!item) return null;
      item.status = status;
      item.reviewedBy = reviewedBy;
      item.reviewedAt = new Date().toISOString();
      item.updatedAt = new Date().toISOString();
      const populated = populateRecommendation(item);
      audit.unshift(stamp({
        _id: randomUUID(),
        actor: reviewedBy,
        event: `recommendation_${status}`,
        platform: item.platform,
        campaignName: populated.campaign.name,
        recommendation: id,
        after: { status }
      }));
      return clone(populated);
    },
    async executeRecommendation(id, actor, executor) {
      const item = recommendations.find((recommendation) => recommendation._id === id);
      if (!item || item.status !== "approved") return null;
      const populated = populateRecommendation(item);
      const result = await executor(populated);
      item.status = "executed";
      item.executedAt = new Date().toISOString();
      item.updatedAt = new Date().toISOString();
      audit.unshift(stamp({
        _id: randomUUID(),
        actor,
        event: "recommendation_executed",
        platform: item.platform,
        campaignName: populated.campaign.name,
        recommendation: id,
        before: { status: "approved" },
        after: { status: "executed", providerResult: result }
      }));
      return clone({ recommendation: populateRecommendation(item), result });
    },
    async getAudit() {
      return clone(audit.slice(0, 50));
    },
    async getSummary() {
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

      const byPlatformMap = campaigns.reduce((acc, campaign) => {
        acc[campaign.platform] ||= { spend: 0, leads: 0, cpl: 0 };
        acc[campaign.platform].spend += campaign.metrics.spend;
        acc[campaign.platform].leads += campaign.metrics.leads;
        acc[campaign.platform].cpl = Math.round(acc[campaign.platform].spend / Math.max(acc[campaign.platform].leads, 1));
        return acc;
      }, {});

      return {
        totals: {
          ...totals,
          cpl: Math.round(totals.spend / Math.max(totals.leads, 1)),
          roas: Number((totals.revenue / Math.max(totals.spend, 1)).toFixed(2))
        },
        byPlatform: Object.entries(byPlatformMap).map(([platform, values]) => ({ platform, ...values })),
        pendingRecommendations: recommendations.filter((item) => item.status === "pending").length,
        approvedRecommendations: recommendations.filter((item) => item.status === "approved").length,
        executedRecommendations: recommendations.filter((item) => item.status === "executed").length
      };
    }
  };
}
