const DEFAULT_API_VERSION = "v21";
const GOOGLE_ADS_SCOPE = "https://www.googleapis.com/auth/adwords";
const GOOGLE_ADS_DEBUG = process.env.GOOGLE_ADS_DEBUG === "true";

export class GoogleAdsError extends Error {
  constructor(message, { status, code, details } = {}) {
    super(message);
    this.name = "GoogleAdsError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function normalizeCustomerId(value) {
  return String(value || "").replace(/\D/g, "");
}

function compactObject(value = {}) {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined && item !== null && item !== "")
  );
}

function mask(value = "", visibleStart = 6, visibleEnd = 4) {
  const text = String(value || "");
  if (!text) return "";
  if (text.length <= visibleStart + visibleEnd) return "***";
  return `${text.slice(0, visibleStart)}...${text.slice(-visibleEnd)}`;
}

function logGoogleAds(step, data = {}) {
  if (!GOOGLE_ADS_DEBUG) return;
  console.log(`[GOOGLE_ADS] ${step}`, data);
}

function logGoogleAdsError(step, error = {}) {
  console.error(`[GOOGLE_ADS] ${step}`, {
    name: error.name,
    message: error.message,
    status: error.status,
    code: error.code,
    details: error.details
  });
}

function toDate(value) {
  return value ? new Date(value + "T00:00:00Z") : null;
}

function formatDate(date) {
  return date.toISOString().slice(0, 10);
}

function getDefaultDateRange({ since, until } = {}) {
  if (since && until) return { since, until };

  const end = toDate(until) || new Date();
  const start = toDate(since) || new Date(end);

  if (!since) start.setUTCDate(end.getUTCDate() - 6);

  return {
    since: formatDate(start),
    until: formatDate(end)
  };
}

export function getGoogleAdsConfigFromAccount(account = {}) {
  const credentials = account.googleCredentials || {};

  const customerId = normalizeCustomerId(account.accountId || process.env.GOOGLE_ADS_CUSTOMER_ID);
  const managerCustomerId = normalizeCustomerId(account.managerCustomerId || process.env.GOOGLE_ADS_LOGIN_CUSTOMER_ID);

  const developerToken = String(credentials.developerToken || process.env.GOOGLE_ADS_DEVELOPER_TOKEN || "").trim();
  const clientId = String(credentials.clientId || process.env.GOOGLE_ADS_CLIENT_ID || "").trim();
  const clientSecret = String(credentials.clientSecret || process.env.GOOGLE_ADS_CLIENT_SECRET || "").trim();
  const refreshToken = String(credentials.refreshToken || process.env.GOOGLE_ADS_REFRESH_TOKEN || "").trim();

  const config = {
    configured: Boolean(customerId && developerToken && clientId && clientSecret && refreshToken),
    apiVersion: account.googleAdsApiVersion || process.env.GOOGLE_ADS_API_VERSION || DEFAULT_API_VERSION,
    accountId: account._id || account.id,
    accountName: account.name,
    customerId,
    managerCustomerId,
    developerToken,
    clientId,
    clientSecret,
    refreshToken
  };

  logGoogleAds("config_loaded", {
    configured: config.configured,
    apiVersion: config.apiVersion,
    customerId: config.customerId,
    managerCustomerId: config.managerCustomerId || null,
    hasDeveloperToken: Boolean(config.developerToken),
    clientIdPreview: mask(config.clientId),
    hasClientSecret: Boolean(config.clientSecret),
    refreshTokenPreview: mask(config.refreshToken)
  });

  return config;
}

function assertConfigured(config) {
  if (!config.configured) {
    throw new GoogleAdsError(
      "Google Ads no está configurado. Revisa Customer ID, Developer Token, OAuth Client ID, Client Secret y Refresh Token.",
      {
        status: 400,
        code: "GOOGLE_ADS_NOT_CONFIGURED"
      }
    );
  }
}

async function getAccessToken(config) {
  assertConfigured(config);

  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    refresh_token: config.refreshToken,
    grant_type: "refresh_token"
  });

  const startedAt = Date.now();

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body
  });

  const payload = await response.json().catch(() => ({}));

  logGoogleAds("oauth_refresh_response", {
    status: response.status,
    ok: response.ok,
    durationMs: Date.now() - startedAt,
    hasAccessToken: Boolean(payload.access_token),
    expiresIn: payload.expires_in,
    tokenType: payload.token_type,
    error: payload.error,
    errorDescription: payload.error_description
  });

  if (!response.ok || payload.error) {
    const message =
      payload.error === "invalid_grant"
        ? "Google Ads rechazó el refresh token. Genera uno nuevo con el mismo OAuth Client ID/Secret, scope https://www.googleapis.com/auth/adwords y un usuario con acceso a la cuenta."
        : payload.error_description || payload.error || "No pudimos renovar el token OAuth de Google Ads.";

    throw new GoogleAdsError(message, {
      status: response.status || 502,
      code: payload.error || "GOOGLE_OAUTH_FAILED",
      details: compactObject({
        error: payload.error,
        errorDescription: payload.error_description
      })
    });
  }

  return payload.access_token;
}

async function searchStream(query, config, label = "query") {
  const accessToken = await getAccessToken(config);

  const url =
    "https://googleads.googleapis.com/" +
    config.apiVersion +
    "/customers/" +
    config.customerId +
    "/googleAds:searchStream";

  const headers = compactObject({
    authorization: "Bearer " + accessToken,
    "developer-token": config.developerToken,
    "login-customer-id": config.managerCustomerId,
    "content-type": "application/json"
  });

  logGoogleAds("search_start", {
    label,
    customerId: config.customerId,
    managerCustomerId: config.managerCustomerId || null,
    apiVersion: config.apiVersion,
    query: query.replace(/\s+/g, " ").trim()
  });

  const startedAt = Date.now();

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ query })
  });

  const text = await response.text();
  let payload = {};

  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }

  const requestId =
    response.headers.get("request-id") ||
    response.headers.get("x-request-id") ||
    response.headers.get("requestid");

  logGoogleAds("search_response", {
    label,
    status: response.status,
    ok: response.ok,
    durationMs: Date.now() - startedAt,
    requestId,
    resultCount: Array.isArray(payload)
      ? payload.reduce((sum, batch) => sum + (batch.results?.length || 0), 0)
      : null,
    hasError: Boolean(payload.error)
  });

  if (!response.ok || payload.error) {
    const error = payload.error || payload || {};
    console.error("[GOOGLE_ADS] search_error_raw", JSON.stringify(error, null, 2));

    throw new GoogleAdsError(error.message || "Google Ads API no devolvió datos para esta cuenta.", {
      status: response.status || 502,
      code: error.status || "GOOGLE_ADS_REQUEST_FAILED",
      details: compactObject({
        errors: error.details,
        requestId,
        raw: payload.raw
      })
    });
  }

  return (Array.isArray(payload) ? payload : [])
    .flatMap((batch) => batch.results || [])
    .filter(Boolean);
}

async function mutateGoogleAds(operations = [], config, { validateOnly = false, label = "mutate" } = {}) {
  const accessToken = await getAccessToken(config);
  const url =
    "https://googleads.googleapis.com/" +
    config.apiVersion +
    "/customers/" +
    config.customerId +
    "/googleAds:mutate";

  const headers = compactObject({
    authorization: "Bearer " + accessToken,
    "developer-token": config.developerToken,
    "login-customer-id": config.managerCustomerId,
    "content-type": "application/json"
  });

  const body = compactObject({
    mutateOperations: operations,
    partialFailure: false,
    validateOnly
  });

  logGoogleAds("mutate_start", {
    label,
    customerId: config.customerId,
    managerCustomerId: config.managerCustomerId || null,
    operationCount: operations.length,
    validateOnly
  });

  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });

  const text = await response.text();
  let payload = {};

  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { raw: text };
  }

  const requestId =
    response.headers.get("request-id") ||
    response.headers.get("x-request-id") ||
    response.headers.get("requestid");

  logGoogleAds("mutate_response", {
    label,
    status: response.status,
    ok: response.ok,
    requestId,
    hasError: Boolean(payload.error)
  });

  if (!response.ok || payload.error) {
    const error = payload.error || payload || {};
    console.error("[GOOGLE_ADS] mutate_error_raw", JSON.stringify(error, null, 2));

    throw new GoogleAdsError(error.message || "Google Ads API rechazó la actualización.", {
      status: response.status || 502,
      code: error.status || "GOOGLE_ADS_MUTATE_FAILED",
      details: compactObject({
        errors: error.details,
        requestId,
        raw: payload.raw
      })
    });
  }

  return { requestId, payload };
}

function microsFromDailyBudget(value) {
  const amount = Number(value || 0);
  return Math.max(1000000, Math.round(amount * 1000000));
}

function cleanGoogleName(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 255);
}

function normalizeKeywordMatchType(value = "") {
  const text = String(value || "").toLowerCase();
  if (text.includes("exact")) return "EXACT";
  if (text.includes("frase") || text.includes("phrase")) return "PHRASE";
  return "BROAD";
}

function buildFinalUrl(url = "") {
  const text = String(url || "").trim();
  if (/^https?:\/\//i.test(text)) return text;
  return "https://example.com";
}

function buildSearchCampaignOperations(proposal = {}, config) {
  const customer = "customers/" + config.customerId;
  const structure = proposal.estructuraCampana || {};
  const adGroups = Array.isArray(proposal.gruposDeAnuncios) ? proposal.gruposDeAnuncios.slice(0, 2) : [];
  const campaignBudgetResource = customer + "/campaignBudgets/-1";
  const campaignResource = customer + "/campaigns/-2";
  const campaignName = cleanGoogleName(structure.nombre || "DoctorMarket Search IA " + new Date().toISOString().slice(0, 10));
  const operations = [
    {
      campaignBudgetOperation: {
        create: {
          resourceName: campaignBudgetResource,
          name: cleanGoogleName(campaignName + " | Budget"),
          amountMicros: microsFromDailyBudget(structure.presupuestoDiarioSugerido || 5000),
          deliveryMethod: "STANDARD",
          explicitlyShared: false
        }
      }
    },
    {
      campaignOperation: {
        create: {
          resourceName: campaignResource,
          name: campaignName,
          status: "PAUSED",
          advertisingChannelType: "SEARCH",
          campaignBudget: campaignBudgetResource,
          containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
          manualCpc: {},
          networkSettings: {
            targetGoogleSearch: true,
            targetSearchNetwork: true,
            targetContentNetwork: false,
            targetPartnerSearchNetwork: false
          }
        }
      }
    }
  ];

  adGroups.forEach((group, groupIndex) => {
    const adGroupResource = customer + "/adGroups/-" + (10 + groupIndex);
    operations.push({
      adGroupOperation: {
        create: {
          resourceName: adGroupResource,
          campaign: campaignResource,
          name: cleanGoogleName(group.nombre || "Grupo IA " + (groupIndex + 1)),
          status: "PAUSED",
          type: "SEARCH_STANDARD",
          cpcBidMicros: 1000000
        }
      }
    });

    (group.keywords || []).slice(0, 6).forEach((keyword, keywordIndex) => {
      const term = cleanGoogleName(keyword.termino || keyword.name || "");
      if (!term) return;
      operations.push({
        adGroupCriterionOperation: {
          create: {
            adGroup: adGroupResource,
            status: "PAUSED",
            keyword: {
              text: term,
              matchType: normalizeKeywordMatchType(keyword.matchType)
            }
          }
        }
      });
    });

    (group.keywordsNegativas || []).slice(0, 8).forEach((keyword, negativeIndex) => {
      const term = cleanGoogleName(keyword);
      if (!term) return;
      operations.push({
        adGroupCriterionOperation: {
          create: {
            adGroup: adGroupResource,
            negative: true,
            keyword: {
              text: term,
              matchType: "BROAD"
            }
          }
        }
      });
    });

    const firstAd = (group.anuncios || [])[0] || {};
    const headlines = (firstAd.titulos || []).slice(0, 8).map((text) => ({ text: cleanGoogleName(text).slice(0, 30) })).filter((item) => item.text);
    const descriptions = (firstAd.descripciones || []).slice(0, 3).map((text) => ({ text: cleanGoogleName(text).slice(0, 90) })).filter((item) => item.text);

    if (headlines.length >= 3 && descriptions.length >= 2) {
      operations.push({
        adGroupAdOperation: {
          create: {
            adGroup: adGroupResource,
            status: "PAUSED",
            ad: {
              finalUrls: [buildFinalUrl(firstAd.urlFinal)],
              responsiveSearchAd: {
                headlines,
                descriptions
              }
            }
          }
        }
      });
    }
  });

  return operations;
}

export async function createPausedSearchCampaignFromRecommendation(recommendation = {}, account = {}) {
  const config = getGoogleAdsConfigFromAccount(account);
  assertConfigured(config);

  const proposal = recommendation.action?.payload?.fullProposal;
  if (!proposal || proposal.error) {
    throw new GoogleAdsError("La recomendación no contiene una propuesta Google Ads estructurada para ejecutar.", {
      status: 400,
      code: "GOOGLE_ADS_PROPOSAL_MISSING"
    });
  }

  const operations = buildSearchCampaignOperations(proposal, config);
  const validateOnly = process.env.GOOGLE_ADS_VALIDATE_ONLY === "true";
  const result = await mutateGoogleAds(operations, config, {
    validateOnly,
    label: "create_paused_search_campaign"
  });

  return {
    ok: true,
    dryRun: validateOnly,
    platform: "Google Ads",
    executedAction: recommendation.action?.type,
    target: recommendation.action?.target,
    operationCount: operations.length,
    requestId: result.requestId,
    providerPayload: result.payload,
    providerMessage: validateOnly
      ? "Google Ads validó la campaña Search pausada, pero no la creó porque GOOGLE_ADS_VALIDATE_ONLY=true."
      : "Campaña Search creada en Google Ads en estado PAUSED para revisión antes de activar inversión."
  };
}

function buildCampaignListQuery() {
  return `
    SELECT
      campaign.id,
      campaign.name,
      campaign.status,
      campaign.advertising_channel_type,
      campaign.bidding_strategy_type,
      campaign.optimization_score,
      campaign_budget.amount_micros,
      campaign_budget.delivery_method
    FROM campaign
    WHERE campaign.status IN ('ENABLED', 'PAUSED')
    ORDER BY campaign.name ASC
  `;
}

function buildCampaignMetricsQuery({ since, until }) {
  return `
    SELECT
      campaign.id,
      campaign.name,
      campaign.status,
      campaign.advertising_channel_type,
      campaign.bidding_strategy_type,
      campaign.optimization_score,
      campaign_budget.amount_micros,
      campaign_budget.delivery_method,
      metrics.cost_micros,
      metrics.impressions,
      metrics.clicks,
      metrics.ctr,
      metrics.average_cpc,
      metrics.average_cpm,
      metrics.conversions,
      metrics.conversions_value,
      segments.date
    FROM campaign
    WHERE campaign.status IN ('ENABLED', 'PAUSED')
      AND segments.date BETWEEN '${since}' AND '${until}'
    ORDER BY segments.date ASC
  `;
}

function buildAdGroupQuery({ since, until }) {
  return `
    SELECT
      campaign.id,
      ad_group.id,
      ad_group.name,
      ad_group.status,
      ad_group.type,
      metrics.cost_micros,
      metrics.impressions,
      metrics.clicks,
      metrics.ctr,
      metrics.average_cpc,
      metrics.average_cpm,
      metrics.conversions,
      metrics.conversions_value,
      segments.date
    FROM ad_group
    WHERE campaign.status IN ('ENABLED', 'PAUSED')
      AND ad_group.status IN ('ENABLED', 'PAUSED')
      AND segments.date BETWEEN '${since}' AND '${until}'
    ORDER BY segments.date ASC
  `;
}

function buildGeoPerformanceQuery({ since, until }) {
  return `
    SELECT
      campaign.id,
      campaign.name,
      geographic_view.country_criterion_id,
      geographic_view.location_type,
      metrics.cost_micros,
      metrics.impressions,
      metrics.clicks,
      metrics.ctr,
      metrics.average_cpc,
      metrics.average_cpm,
      metrics.conversions,
      metrics.conversions_value,
      segments.date
    FROM geographic_view
    WHERE segments.date BETWEEN '${since}' AND '${until}'
    ORDER BY metrics.clicks DESC
  `;
}

function buildSearchTermsQuery({ since, until }) {
  return `
    SELECT
      campaign.id,
      campaign.name,
      ad_group.id,
      ad_group.name,
      search_term_view.search_term,
      search_term_view.status,
      metrics.cost_micros,
      metrics.impressions,
      metrics.clicks,
      metrics.ctr,
      metrics.average_cpc,
      metrics.average_cpm,
      metrics.conversions,
      metrics.conversions_value
    FROM search_term_view
    WHERE segments.date BETWEEN '${since}' AND '${until}'
    ORDER BY metrics.clicks DESC
  `;
}

function buildKeywordQuery({ since, until }) {
  return `
    SELECT
      campaign.id,
      campaign.name,
      ad_group.id,
      ad_group.name,
      ad_group_criterion.criterion_id,
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      ad_group_criterion.status,
      metrics.cost_micros,
      metrics.impressions,
      metrics.clicks,
      metrics.ctr,
      metrics.average_cpc,
      metrics.average_cpm,
      metrics.conversions,
      metrics.conversions_value
    FROM keyword_view
    WHERE segments.date BETWEEN '${since}' AND '${until}'
    ORDER BY metrics.clicks DESC
  `;
}

function collectGeoTargetResourceNames(rows = []) {
  const names = new Set();

  for (const row of rows) {
    const geographicView = row.geographicView || {};

    if (geographicView.countryCriterionId) {
      names.add(`geoTargetConstants/${geographicView.countryCriterionId}`);
    }
  }

  return [...names].filter(Boolean);
}

function chunkArray(items = [], size = 100) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function buildGeoTargetConstantsQuery(resourceNames = []) {
  const quoted = resourceNames
    .map((name) => `'${String(name).replaceAll("'", "\\'")}'`)
    .join(",");

  return `
    SELECT
      geo_target_constant.resource_name,
      geo_target_constant.id,
      geo_target_constant.name,
      geo_target_constant.country_code,
      geo_target_constant.target_type,
      geo_target_constant.status,
      geo_target_constant.parent_geo_target
    FROM geo_target_constant
    WHERE geo_target_constant.resource_name IN (${quoted})
  `;
}

async function resolveGeoTargetConstants(geoRows, config) {
  const resourceNames = collectGeoTargetResourceNames(geoRows);

  console.log("[GOOGLE_GEO_RESOURCES]", {
    count: resourceNames.length,
    sample: resourceNames.slice(0, 10)
  });

  if (!resourceNames.length) return [];

  const rows = [];

  for (const chunk of chunkArray(resourceNames, 100)) {
    try {
      const result = await searchStream(
        buildGeoTargetConstantsQuery(chunk),
        config,
        "geo_target_constants"
      );
      rows.push(...result);
    } catch (error) {
      logGoogleAdsError("optional_geo_target_constants_failed", error);
    }
  }

  console.log("[GOOGLE_GEO_TARGET_ROWS]", {
    count: rows.length,
    sample: rows.slice(0, 5)
  });

  return rows;
}

export async function getGoogleAdsSnapshot(options = {}) {
  const config = options.config || getGoogleAdsConfigFromAccount(options.account || {});
  const dateRange = getDefaultDateRange(options);

  const startedAt = Date.now();

  try {
    const [campaignRows, metricRows, adGroupRows, geoRows, searchTermRows, keywordRows] = await Promise.all([
      searchStream(buildCampaignListQuery(), config, "campaign_list"),
      searchStream(buildCampaignMetricsQuery(dateRange), config, "campaign_metrics"),
      searchStream(buildAdGroupQuery(dateRange), config, "ad_group_metrics").catch((error) => {
        logGoogleAdsError("optional_ad_group_failed", error);
        return [];
      }),
      searchStream(buildGeoPerformanceQuery(dateRange), config, "geo_performance").catch((error) => {
        logGoogleAdsError("optional_geo_failed", error);
        return [];
      }),
      searchStream(buildSearchTermsQuery(dateRange), config, "search_terms").catch((error) => {
        logGoogleAdsError("optional_search_terms_failed", error);
        return [];
      }),
      searchStream(buildKeywordQuery(dateRange), config, "keywords").catch((error) => {
        logGoogleAdsError("optional_keywords_failed", error);
        return [];
      })
    ]);

    console.log("[GOOGLE_GEO_SAMPLE]", geoRows.slice(0, 3));

    const geoTargetRows = await resolveGeoTargetConstants(geoRows, config);

    const result = {
      account: {
        id: config.customerId,
        name: config.accountName || "Google Ads",
        managerCustomerId: config.managerCustomerId || null,
        apiVersion: config.apiVersion
      },
      dateRange,
      campaignRows,
      metricRows,
      adGroupRows,
      geoRows,
      geoTargetRows,
      searchTermRows,
      keywordRows
    };

    console.log("[GOOGLE_API_RAW]", {
      durationMs: Date.now() - startedAt,
      geoRows: geoRows.length,
      geoTargetRows: geoTargetRows.length,
      searchTermRows: searchTermRows.length,
      keywordRows: keywordRows.length
    });

    return result;
  } catch (error) {
    logGoogleAdsError("snapshot_failed", error);
    throw error;
  }
}