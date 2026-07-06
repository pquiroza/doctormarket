import { Router } from "express";
import { Campaign } from "../models/Campaign.js";
import { generateRecommendations } from "../services/agentEngine.js";
import { getGoogleAdsConfigFromAccount, getGoogleAdsSnapshot, GoogleAdsError } from "../services/google/googleAdsClient.js";
import { mapGoogleSnapshotToCampaigns } from "../services/google/googleAdsMapper.js";
import { getMetaAdsConfigFromAccount, getMetaAdsSnapshot, MetaAdsError } from "../services/meta/metaAdsClient.js";
import { mapMetaSnapshotToCampaigns } from "../services/meta/metaAdsMapper.js";
import { requirePermission } from "../lib/roles.js";
import { clearDashboardCache } from "./dashboard.js";

function getAccountIds(req) {
  const raw = req.query.accountIds || req.body?.accountIds || "";
  return Array.isArray(raw)
    ? raw
    : String(raw).split(",").map((id) => id.trim()).filter(Boolean);
}

function getAppIds(req) {
  const raw = req.query.appIds || req.body?.appIds || "";
  return Array.isArray(raw)
    ? raw
    : String(raw).split(",").map((id) => id.trim()).filter(Boolean);
}

function getDateRange(req) {
  return {
    since: req.query.since || req.body?.since,
    until: req.query.until || req.body?.until
  };
}

function buildMetaDebugObject(snapshot, campaigns) {
  return {
    account: snapshot.account || null,
    campaigns: snapshot.campaigns || [],
    adsets: snapshot.adsets || [],
    ads: snapshot.ads || [],
    insights: snapshot.insights || [],
    adsetInsights: snapshot.adsetInsights || [],
    adInsights: snapshot.adInsights || [],
    placementInsights: snapshot.placementInsights || [],
    leadForms: snapshot.leadForms || [],
    mappedCampaigns: campaigns.map((campaign) => ({
      id: campaign._id,
      externalId: campaign.externalId,
      name: campaign.name,
      sourceAccountId: campaign.sourceAccountId,
      sourceAccountName: campaign.sourceAccountName,
      apps: campaign.apps || [],
      appIds: campaign.appIds || [],
      metrics: campaign.metrics,
      rawMeta: campaign.rawMeta
    })),
    counts: {
      campaigns: snapshot.campaigns?.length || 0,
      adsets: snapshot.adsets?.length || 0,
      ads: snapshot.ads?.length || 0,
      insights: snapshot.insights?.length || 0,
      leadForms: snapshot.leadForms?.length || 0,
      mappedCampaigns: campaigns.length
    }
  };
}

function buildGoogleDebugObject(snapshot, campaigns) {
  return {
    account: snapshot.account || null,
    dateRange: snapshot.dateRange || null,
    campaignRows: snapshot.campaignRows || [],
    metricRows: snapshot.metricRows || [],
    adGroupRows: snapshot.adGroupRows || [],
    geoRows: snapshot.geoRows || [],
    geoTargetRows: snapshot.geoTargetRows || [],
    searchTermRows: snapshot.searchTermRows || [],
    keywordRows: snapshot.keywordRows || [],
    mappedCampaigns: campaigns.map((campaign) => ({
      id: campaign._id,
      externalId: campaign.externalId,
      name: campaign.name,
      sourceAccountId: campaign.sourceAccountId,
      sourceAccountName: campaign.sourceAccountName,
      metrics: campaign.metrics,
      geoPerformance: campaign.geoPerformance || [],
      searchTerms: campaign.searchTerms || [],
      keywords: campaign.keywords || [],
      rawGoogle: campaign.rawGoogle
    })),
    counts: {
      campaignRows: snapshot.campaignRows?.length || 0,
      metricRows: snapshot.metricRows?.length || 0,
      adGroupRows: snapshot.adGroupRows?.length || 0,
      geoRows: snapshot.geoRows?.length || 0,
      geoTargetRows: snapshot.geoTargetRows?.length || 0,
      searchTermRows: snapshot.searchTermRows?.length || 0,
      keywordRows: snapshot.keywordRows?.length || 0,
      mappedCampaigns: campaigns.length
    }
  };
}

function serializeSyncError(error) {
  return {
    name: error.name,
    message: error.message,
    status: error.status || 500,
    code: error.code || "SYNC_ERROR",
    type: error.type,
    fbtraceId: error.fbtraceId,
    details: error.details
  };
}

export const campaignRouter = Router();

campaignRouter.get("/", async (req, res) => {
  if (req.app.locals.store) {
    return res.json(
      await req.app.locals.store.getCampaigns({
        accountIds: getAccountIds(req),
        appIds: getAppIds(req),
        ...getDateRange(req),
        user: req.user
      })
    );
  }

  const campaigns = await Campaign.find().sort({ "metrics.spend": -1 });
  res.json(campaigns);
});

campaignRouter.post("/sync", requirePermission("campaigns:sync"), async (req, res) => {
  console.log("[CAMPAIGNS_SYNC] request received");
  console.log("[CAMPAIGNS_SYNC] authorization header:", req.headers.authorization ? "PRESENTE" : "NO PRESENTE");
  console.log("[CAMPAIGNS_SYNC] body:", req.body);
  console.log("[CAMPAIGNS_SYNC] query:", req.query);

  if (req.app.locals.store) {
    const accountIds = getAccountIds(req);
    const appIds = getAppIds(req);
    const dateRange = getDateRange(req);

    const selectedAccounts = await req.app.locals.store.getAccountsByIds(accountIds, req.user);

    console.log("[CAMPAIGNS_SYNC] selected accounts", selectedAccounts.map((account) => ({
      id: account._id,
      name: account.name,
      provider: account.provider,
      status: account.status
    })));

    const results = [];
    const errors = [];

    for (const account of selectedAccounts) {
      console.log("[SYNC_ACCOUNT]", {
        id: account._id,
        name: account.name,
        provider: account.provider,
        accountId: account.accountId
      });

      if (account.provider === "Meta Ads") {
        try {
          const config = getMetaAdsConfigFromAccount(account);
          const snapshot = await getMetaAdsSnapshot({ config, ...dateRange });
          const campaigns = mapMetaSnapshotToCampaigns(snapshot, account);

          await req.app.locals.store.replacePlatformCampaigns("Meta Ads", campaigns, account._id);

          results.push({
            provider: "Meta Ads",
            accountId: account._id,
            adAccountId: account.accountId,
            account: snapshot.account?.name || account.name,
            campaigns: campaigns.length,
            metaObject: buildMetaDebugObject(snapshot, campaigns)
          });
        } catch (error) {
          console.error("[META_SYNC_ERROR]", serializeSyncError(error));

          errors.push({
            provider: "Meta Ads",
            accountId: account._id,
            account: account.name,
            error: serializeSyncError(error)
          });
        }
      }

      if (account.provider === "Google Ads") {
        try {
          const config = getGoogleAdsConfigFromAccount(account);
          const snapshot = await getGoogleAdsSnapshot({ config, ...dateRange });
          const campaigns = mapGoogleSnapshotToCampaigns(snapshot, account);

          await req.app.locals.store.replacePlatformCampaigns("Google Ads", campaigns, account._id);

          results.push({
            provider: "Google Ads",
            accountId: account._id,
            adAccountId: account.accountId,
            account: account.name,
            campaigns: campaigns.length,
            googleObject: buildGoogleDebugObject(snapshot, campaigns)
          });
        } catch (error) {
          console.error("[GOOGLE_SYNC_ERROR]", serializeSyncError(error));

          errors.push({
            provider: "Google Ads",
            accountId: account._id,
            account: account.name,
            error: serializeSyncError(error)
          });
        }
      }
    }

    const result = await req.app.locals.store.sync({
      accountIds,
      appIds,
      ...dateRange,
      user: req.user
    });

    clearDashboardCache();

    await req.app.locals.store.recordAudit({
      actor: req.user?.email || req.user?.uid || "unknown",
      event: "campaigns_synced",
      platform: selectedAccounts.map((account) => account.provider).filter(Boolean).join(" + ") || "Ads",
      campaignName: "Sincronizacion de cuentas",
      resourceType: "campaign_sync",
      after: {
        accountIds,
        appIds,
        selectedAccounts: selectedAccounts.length,
        results,
        errors,
        syncedCampaigns: result.syncedCampaigns,
        generatedRecommendations: result.generatedRecommendations,
        range: dateRange
      }
    });

    const hasSuccess = results.length > 0;
    const status = hasSuccess ? 200 : errors.length ? 502 : 200;

    return res.status(status).json({
      source: "selected_accounts",
      selectedAccounts: selectedAccounts.length,
      results,
      errors,
      syncedCampaigns: result.syncedCampaigns,
      generatedRecommendations: result.generatedRecommendations
    });
  }

  const campaigns = await Campaign.find();
  const recommendations = await generateRecommendations(campaigns);
  res.json({
    syncedCampaigns: campaigns.length,
    generatedRecommendations: recommendations.length
  });
});