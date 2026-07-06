const ACTIVE_OR_PAUSED = ["ACTIVE", "PAUSED"];

const DEFAULT_FIELDS = {
  account: "account_id,name,currency,timezone_name,account_status,business{name}",
  campaigns: "id,name,status,effective_status,configured_status,objective,buying_type,daily_budget,lifetime_budget,budget_remaining,bid_strategy,start_time,stop_time,created_time,updated_time,issues_info",
  campaignsFallback: "id,name,status,effective_status,objective,buying_type,daily_budget,lifetime_budget,start_time,stop_time,created_time,updated_time",
  adsets: "id,name,campaign_id,status,effective_status,configured_status,daily_budget,lifetime_budget,budget_remaining,bid_amount,bid_strategy,optimization_goal,billing_event,targeting,promoted_object,learning_stage_info,issues_info",
  adsetsFallback: "id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,optimization_goal,billing_event,targeting,promoted_object",
  ads: "id,name,campaign_id,adset_id,status,effective_status,configured_status,creative{id,name,thumbnail_url,object_story_spec,asset_feed_spec,effective_object_story_id},issues_info",
  adsFallback: "id,name,campaign_id,adset_id,status,effective_status,creative{id,name,thumbnail_url}",
  insights: "campaign_id,campaign_name,spend,impressions,clicks,ctr,cpc,cpm,reach,frequency,actions,cost_per_action_type,conversions,cost_per_conversion",
  adInsights: "campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,clicks,ctr,cpc,cpm,reach,frequency,actions,cost_per_action_type,quality_ranking,engagement_rate_ranking,conversion_rate_ranking",
  adsetInsights: "campaign_id,campaign_name,adset_id,adset_name,spend,impressions,clicks,ctr,cpc,cpm,reach,frequency,actions,cost_per_action_type",
  placementInsights: "campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,impressions,clicks,ctr,cpc,cpm,reach,frequency",
  leadForms: "id,name,status,leads_count,created_time,locale,privacy_policy_url,questions"
};

export class MetaAdsError extends Error {
  constructor(message, { status, code, type, fbtraceId, details } = {}) {
    super(message);
    this.name = "MetaAdsError";
    this.status = status;
    this.code = code;
    this.type = type;
    this.fbtraceId = fbtraceId;
    this.details = details;
  }
}

export function getMetaAdsConfig() {
  const token = process.env.META_ADS_ACCESS_TOKEN;
  const adAccountId = normalizeAdAccountId(process.env.META_AD_ACCOUNT_ID || process.env.META_ADS_ACCOUNT_ID);
  const graphVersion = process.env.META_GRAPH_VERSION || "v24.0";

  return buildMetaAdsConfig({ token, adAccountId, graphVersion });
}

export function getMetaAdsConfigFromAccount(account) {
  return buildMetaAdsConfig({
    token: account?.accessToken,
    adAccountId: account?.accountId,
    graphVersion: account?.graphVersion || process.env.META_GRAPH_VERSION || "v24.0",
    accountId: account?._id,
    accountName: account?.name
  });
}

function buildMetaAdsConfig({ token, adAccountId, graphVersion, accountId, accountName }) {
  const normalizedToken = token && String(token).trim();
  const normalizedAccountId = normalizeAdAccountId(adAccountId);

  return {
    configured: Boolean(normalizedToken && normalizedAccountId && normalizedToken !== "replace_me"),
    graphVersion: graphVersion || "v24.0",
    adAccountId: normalizedAccountId,
    token: normalizedToken,
    accountId,
    accountName
  };
}

export function normalizeAdAccountId(value) {
  if (!value) return "";
  const trimmed = String(value).trim();
  return trimmed.startsWith("act_") ? trimmed : "act_" + trimmed;
}

function getBaseUrl(config = getMetaAdsConfig()) {
  return "https://graph.facebook.com/" + config.graphVersion;
}

function assertConfigured(config) {
  if (!config.configured) {
    throw new MetaAdsError("Meta Ads no está configurado. Agrega una cuenta Meta Ads activa con Account ID y token, o define META_AD_ACCOUNT_ID y META_ADS_ACCESS_TOKEN en .env.", {
      status: 400,
      code: "META_NOT_CONFIGURED"
    });
  }
}

async function requestGraph(path, params = {}, config = getMetaAdsConfig()) {
  assertConfigured(config);

  const url = new URL(getBaseUrl(config) + "/" + path.replace(/^\//, ""));
  url.searchParams.set("access_token", config.token);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, typeof value === "object" ? JSON.stringify(value) : String(value));
    }
  }

  const response = await fetch(url);
  const payload = await response.json().catch(() => ({}));

  if (!response.ok || payload.error) {
    const error = payload.error || {};
    throw new MetaAdsError(error.message || "Meta Ads API request failed", {
      status: response.status,
      code: error.code,
      type: error.type,
      fbtraceId: error.fbtrace_id,
      details: error
    });
  }

  return payload;
}

async function requestAllPagesOptional(path, params = {}, config = getMetaAdsConfig()) {
  try {
    return await requestAllPages(path, params, config);
  } catch (error) {
    console.warn("Meta optional request failed", { path, code: error.code, message: error.message });
    return [];
  }
}

async function requestAllPagesWithFallback(path, params, fallbackParams, config = getMetaAdsConfig()) {
  try {
    return await requestAllPages(path, params, config);
  } catch (error) {
    console.warn("Meta request fallback", { path, code: error.code, message: error.message });
    return requestAllPages(path, fallbackParams, config);
  }
}

async function requestAllPages(path, params = {}, config = getMetaAdsConfig()) {
  const firstPage = await requestGraph(path, params, config);
  const rows = [...(firstPage.data || [])];
  let nextUrl = firstPage.paging?.next;

  while (nextUrl) {
    const response = await fetch(nextUrl);
    const payload = await response.json().catch(() => ({}));

    if (!response.ok || payload.error) {
      const error = payload.error || {};
      throw new MetaAdsError(error.message || "Meta Ads pagination request failed", {
        status: response.status,
        code: error.code,
        type: error.type,
        fbtraceId: error.fbtrace_id,
        details: error
      });
    }

    rows.push(...(payload.data || []));
    nextUrl = payload.paging?.next;
  }

  return rows;
}

export async function getAdAccount(config = getMetaAdsConfig()) {
  return requestGraph(config.adAccountId, { fields: DEFAULT_FIELDS.account }, config);
}

export async function listCampaigns(config = getMetaAdsConfig()) {
  return requestAllPagesWithFallback(config.adAccountId + "/campaigns", {
    fields: DEFAULT_FIELDS.campaigns,
    effective_status: ACTIVE_OR_PAUSED,
    limit: 250
  }, {
    fields: DEFAULT_FIELDS.campaignsFallback,
    effective_status: ACTIVE_OR_PAUSED,
    limit: 250
  }, config);
}

export async function listAdSets(config = getMetaAdsConfig()) {
  return requestAllPagesWithFallback(config.adAccountId + "/adsets", {
    fields: DEFAULT_FIELDS.adsets,
    effective_status: ACTIVE_OR_PAUSED,
    limit: 250
  }, {
    fields: DEFAULT_FIELDS.adsetsFallback,
    effective_status: ACTIVE_OR_PAUSED,
    limit: 250
  }, config);
}

export async function listAds(config = getMetaAdsConfig()) {
  return requestAllPagesWithFallback(config.adAccountId + "/ads", {
    fields: DEFAULT_FIELDS.ads,
    effective_status: ACTIVE_OR_PAUSED,
    limit: 250
  }, {
    fields: DEFAULT_FIELDS.adsFallback,
    effective_status: ACTIVE_OR_PAUSED,
    limit: 250
  }, config);
}

export async function getCampaignInsights({ since, until, timeIncrement = 1, config = getMetaAdsConfig() } = {}) {
  const params = {
    level: "campaign",
    fields: DEFAULT_FIELDS.insights,
    limit: 250,
    time_increment: timeIncrement
  };

  if (since && until) {
    params.time_range = { since, until };
  } else {
    params.date_preset = process.env.META_DATE_PRESET || "last_7d";
  }

  return requestAllPages(config.adAccountId + "/insights", params, config);
}


export async function getAdSetInsights({ since, until, timeIncrement = 1, config = getMetaAdsConfig() } = {}) {
  const params = {
    level: "adset",
    fields: DEFAULT_FIELDS.adsetInsights,
    limit: 250,
    time_increment: timeIncrement
  };

  if (since && until) params.time_range = { since, until };
  else params.date_preset = process.env.META_DATE_PRESET || "last_7d";

  return requestAllPagesOptional(config.adAccountId + "/insights", params, config);
}

export async function getAdInsights({ since, until, timeIncrement = 1, config = getMetaAdsConfig() } = {}) {
  const params = {
    level: "ad",
    fields: DEFAULT_FIELDS.adInsights,
    limit: 250,
    time_increment: timeIncrement
  };

  if (since && until) params.time_range = { since, until };
  else params.date_preset = process.env.META_DATE_PRESET || "last_7d";

  return requestAllPagesOptional(config.adAccountId + "/insights", params, config);
}

export async function getPlacementInsights({ since, until, timeIncrement = 1, config = getMetaAdsConfig() } = {}) {
  const params = {
    level: "ad",
    fields: DEFAULT_FIELDS.placementInsights,
    breakdowns: "publisher_platform,platform_position",
    limit: 250,
    time_increment: timeIncrement
  };

  if (since && until) params.time_range = { since, until };
  else params.date_preset = process.env.META_DATE_PRESET || "last_7d";

  return requestAllPagesOptional(config.adAccountId + "/insights", params, config);
}

export async function listLeadForms(config = getMetaAdsConfig()) {
  return requestAllPagesOptional(config.adAccountId + "/leadgen_forms", {
    fields: DEFAULT_FIELDS.leadForms,
    limit: 250
  }, config);
}

export async function getMetaAdsSnapshot(options = {}) {
  const config = options.config || getMetaAdsConfig();
  const [account, campaigns, adsets, ads, insights, adsetInsights, adInsights, placementInsights, leadForms] = await Promise.all([
    getAdAccount(config),
    listCampaigns(config),
    listAdSets(config),
    listAds(config),
    getCampaignInsights({ ...options, config }),
    getAdSetInsights({ ...options, config }),
    getAdInsights({ ...options, config }),
    getPlacementInsights({ ...options, config }),
    listLeadForms(config)
  ]);

  return { account, campaigns, adsets, ads, insights, adsetInsights, adInsights, placementInsights, leadForms };
}
