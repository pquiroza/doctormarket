import { Router } from "express";
import { getAdAccount, getMetaAdsConfig, getMetaAdsConfigFromAccount, getMetaAdsSnapshot, MetaAdsError } from "../../services/meta/metaAdsClient.js";
import { mapMetaSnapshotToCampaigns } from "../../services/meta/metaAdsMapper.js";

export const metaIntegrationRouter = Router();

function getDateRange(query) {
  return {
    since: query.since,
    until: query.until,
    timeIncrement: query.timeIncrement ? Number(query.timeIncrement) : 1
  };
}

async function resolveMetaConfig(req) {
  const account = await req.app.locals.store.getActiveAccount("Meta Ads", req.user);
  if (account) return getMetaAdsConfigFromAccount(account);
  return getMetaAdsConfig();
}

function publicConfig(config) {
  return {
    configured: config.configured,
    graphVersion: config.graphVersion,
    adAccountId: config.adAccountId || null,
    source: config.accountId ? "firebase" : "env",
    accountId: config.accountId || null,
    accountName: config.accountName || null,
    hasToken: Boolean(config.token && config.token !== "replace_me")
  };
}

function sendMetaError(res, error) {
  if (error instanceof MetaAdsError) {
    return res.status(error.status || 502).json({
      message: error.message,
      code: error.code,
      type: error.type,
      fbtraceId: error.fbtraceId
    });
  }

  return res.status(500).json({ message: "Meta Ads integration failed" });
}

metaIntegrationRouter.get("/config", async (req, res) => {
  const config = await resolveMetaConfig(req);
  res.json(publicConfig(config));
});

metaIntegrationRouter.get("/test", async (req, res) => {
  try {
    const config = await resolveMetaConfig(req);
    const account = await getAdAccount(config);
    res.json({ ok: true, config: publicConfig(config), account });
  } catch (error) {
    sendMetaError(res, error);
  }
});

metaIntegrationRouter.get("/campaigns", async (req, res) => {
  try {
    const config = await resolveMetaConfig(req);
    const snapshot = await getMetaAdsSnapshot({ ...getDateRange(req.query), config });
    const campaigns = mapMetaSnapshotToCampaigns(snapshot, { _id: config.accountId, name: config.accountName, accountId: config.adAccountId });

    res.json({
      config: publicConfig(config),
      account: snapshot.account,
      counts: {
        campaigns: snapshot.campaigns.length,
        adsets: snapshot.adsets.length,
        ads: snapshot.ads.length,
        insightRows: snapshot.insights.length
      },
      campaigns
    });
  } catch (error) {
    sendMetaError(res, error);
  }
});

metaIntegrationRouter.post("/sync", async (req, res) => {
  try {
    const config = await resolveMetaConfig(req);
    const snapshot = await getMetaAdsSnapshot({ ...getDateRange(req.body || {}), config });
    const campaigns = mapMetaSnapshotToCampaigns(snapshot, { _id: config.accountId, name: config.accountName, accountId: config.adAccountId });

    await req.app.locals.store.replacePlatformCampaigns("Meta Ads", campaigns, config.accountId);
    const result = await req.app.locals.store.sync({ accountIds: config.accountId ? [config.accountId] : [], user: req.user });

    res.json({
      mode: req.app.locals.mode,
      persisted: true,
      syncedCampaigns: campaigns.length,
      generatedRecommendations: result.generatedRecommendations
    });
  } catch (error) {
    sendMetaError(res, error);
  }
});
