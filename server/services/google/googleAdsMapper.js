function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function microsToMoney(value) {
  return Number((toNumber(value) / 1000000).toFixed(2));
}

function normalizeStatus(status) {
  if (status === "ENABLED") return "active";
  if (status === "PAUSED" || status === "REMOVED") return "paused";
  return "limited";
}

function groupBy(rows = [], keyGetter) {
  return rows.reduce((acc, row) => {
    const key = keyGetter(row);
    if (!key) return acc;
    acc[key] ||= [];
    acc[key].push(row);
    return acc;
  }, {});
}

function metricsFromRow(row = {}) {
  const metrics = row.metrics || {};
  const spend = microsToMoney(metrics.costMicros);
  const clicks = toNumber(metrics.clicks);
  const impressions = toNumber(metrics.impressions);
  const leads = toNumber(metrics.conversions);
  const revenue = toNumber(metrics.conversionsValue);

  return {
    spend,
    impressions,
    clicks,
    leads,
    conversions: leads,
    revenue,
    cpl: leads ? Number((spend / leads).toFixed(2)) : 0,
    cpa: leads ? Number((spend / leads).toFixed(2)) : 0,
    ctr: toNumber(metrics.ctr) || (impressions ? Number((clicks / impressions).toFixed(4)) : 0),
    cpc: microsToMoney(metrics.averageCpc) || (clicks ? Number((spend / clicks).toFixed(2)) : 0),
    cpm: microsToMoney(metrics.averageCpm) || (impressions ? Number(((spend / impressions) * 1000).toFixed(2)) : 0),
    reach: 0,
    frequency: 0,
    conversionRate: clicks ? Number((leads / clicks).toFixed(4)) : 0,
    roas: spend ? Number((revenue / spend).toFixed(2)) : 0
  };
}

function summarizeRows(rows = []) {
  const totals = rows.reduce(
    (acc, row) => {
      const metrics = metricsFromRow(row);
      acc.spend += metrics.spend;
      acc.impressions += metrics.impressions;
      acc.clicks += metrics.clicks;
      acc.leads += metrics.leads;
      acc.revenue += metrics.revenue;
      return acc;
    },
    { spend: 0, impressions: 0, clicks: 0, leads: 0, revenue: 0 }
  );

  return {
    date: rows.at(-1)?.segments?.date || new Date().toISOString().slice(0, 10),
    spend: Number(totals.spend.toFixed(2)),
    impressions: totals.impressions,
    clicks: totals.clicks,
    leads: totals.leads,
    conversions: totals.leads,
    revenue: Number(totals.revenue.toFixed(2)),
    cpl: totals.leads ? Number((totals.spend / totals.leads).toFixed(2)) : 0,
    cpa: totals.leads ? Number((totals.spend / totals.leads).toFixed(2)) : 0,
    ctr: totals.impressions ? Number((totals.clicks / totals.impressions).toFixed(4)) : 0,
    cpc: totals.clicks ? Number((totals.spend / totals.clicks).toFixed(2)) : 0,
    cpm: totals.impressions ? Number(((totals.spend / totals.impressions) * 1000).toFixed(2)) : 0,
    reach: 0,
    frequency: 0,
    conversionRate: totals.clicks ? Number((totals.leads / totals.clicks).toFixed(4)) : 0,
    roas: totals.spend ? Number((totals.revenue / totals.spend).toFixed(2)) : 0
  };
}

function mapHistory(rows = []) {
  return rows
    .map((row) => ({
      date: row.segments?.date,
      ...metricsFromRow(row)
    }))
    .filter((row) => row.date);
}

function buildGeoLookup(rows = []) {
  return rows.reduce((acc, row) => {
    const geo = row.geoTargetConstant || {};
    if (!geo.resourceName) return acc;

    acc[geo.resourceName] = {
      resourceName: geo.resourceName,
      id: geo.id,
      name: geo.name,
      countryCode: geo.countryCode,
      targetType: geo.targetType,
      status: geo.status,
      parentGeoTarget: geo.parentGeoTarget
    };

    return acc;
  }, {});
}

function getGeoName(resourceName, lookup) {
  if (!resourceName) return "";
  return lookup[resourceName]?.name || "";
}

function getGeoType(resourceName, lookup) {
  if (!resourceName) return "";
  return lookup[resourceName]?.targetType || "";
}

function getGeoCountry(resourceName, lookup) {
  if (!resourceName) return "";
  return lookup[resourceName]?.countryCode || "";
}

function getGeoKey(row = {}) {
  const segments = row.segments || {};
  const geo = row.geographicView || {};

  return (
    segments.geoTargetCity ||
    segments.geoTargetRegion ||
    segments.geoTargetCountry ||
    (geo.countryCriterionId ? `geoTargetConstants/${geo.countryCriterionId}` : "")
  );
}

function mapAdGroupEntities(campaignId, rows = []) {
  const rowsByAdGroup = groupBy(
    rows.filter((row) => String(row.campaign?.id) === String(campaignId)),
    (row) => row.adGroup?.id
  );

  return Object.entries(rowsByAdGroup).map(([adGroupId, adGroupRows]) => {
    const first = adGroupRows[0] || {};

    return {
      type: "audience",
      externalId: String(adGroupId),
      name: first.adGroup?.name || "Grupo de anuncios " + adGroupId,
      status: normalizeStatus(first.adGroup?.status),
      configuredStatus: first.adGroup?.status,
      adGroupType: first.adGroup?.type,
      ...summarizeRows(adGroupRows)
    };
  });
}

function mapGeoPerformance(campaignId, rows = [], geoLookup = {}) {
  const campaignRows = rows.filter((row) => String(row.campaign?.id) === String(campaignId));

  const rowsByGeo = groupBy(campaignRows, (row) => {
    const key = getGeoKey(row);
    const locationType = row.geographicView?.locationType || "unknown";
    return `${key}:${locationType}`;
  });

  return Object.entries(rowsByGeo)
    .map(([key, geoRows]) => {
      const first = geoRows[0] || {};
      const segments = first.segments || {};
      const geo = first.geographicView || {};

      const countryResource = segments.geoTargetCountry || (geo.countryCriterionId ? `geoTargetConstants/${geo.countryCriterionId}` : null);
      const regionResource = segments.geoTargetRegion || null;
      const cityResource = segments.geoTargetCity || null;
      const criterionResource = geo.countryCriterionId ? `geoTargetConstants/${geo.countryCriterionId}` : null;

      const countryName = getGeoName(countryResource, geoLookup);
      const regionName = getGeoName(regionResource, geoLookup);
      const cityName = getGeoName(cityResource, geoLookup);
      const criterionName = getGeoName(criterionResource, geoLookup);

      const bestName =
        cityName ||
        regionName ||
        countryName ||
        criterionName ||
        (geo.countryCriterionId ? "Ubicación " + geo.countryCriterionId : "Ubicación sin dato");

      const bestType =
        getGeoType(cityResource, geoLookup) ||
        getGeoType(regionResource, geoLookup) ||
        getGeoType(countryResource, geoLookup) ||
        getGeoType(criterionResource, geoLookup) ||
        "Geo";

      return {
        type: "geo",
        externalId: key,
        name: bestName,
        status: geo.locationType || "Sin tipo",
        locationType: geo.locationType || null,
        countryCriterionId: geo.countryCriterionId || null,

        countryResource,
        regionResource,
        cityResource,
        criterionResource,

        countryName: countryName || criterionName || "—",
        regionName: regionName || "—",
        cityName: cityName || "—",

        countryCode:
          getGeoCountry(cityResource, geoLookup) ||
          getGeoCountry(regionResource, geoLookup) ||
          getGeoCountry(countryResource, geoLookup) ||
          getGeoCountry(criterionResource, geoLookup) ||
          null,

        geoLevel: bestType,
        ...summarizeRows(geoRows)
      };
    })
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 40);
}

function mapSearchTerms(campaignId, rows = []) {
  return rows
    .filter((row) => String(row.campaign?.id) === String(campaignId))
    .sort((a, b) => toNumber(b.metrics?.clicks) - toNumber(a.metrics?.clicks))
    .slice(0, 50)
    .map((row) => {
      const metrics = metricsFromRow(row);
      const searchTerm = row.searchTermView || {};

      return {
        type: "search_term",
        externalId: searchTerm.searchTerm || "",
        name: searchTerm.searchTerm || "Término sin dato",
        status: searchTerm.status || "Sin estado",
        adGroupId: row.adGroup?.id ? String(row.adGroup.id) : null,
        adGroupName: row.adGroup?.name || null,
        ...metrics
      };
    });
}

function mapKeywords(campaignId, rows = []) {
  return rows
    .filter((row) => String(row.campaign?.id) === String(campaignId))
    .sort((a, b) => toNumber(b.metrics?.clicks) - toNumber(a.metrics?.clicks))
    .slice(0, 50)
    .map((row) => {
      const metrics = metricsFromRow(row);
      const criterion = row.adGroupCriterion || {};
      const keyword = criterion.keyword || {};

      return {
        type: "keyword",
        externalId: criterion.criterionId ? String(criterion.criterionId) : "",
        name: keyword.text || "Keyword sin dato",
        status: normalizeStatus(criterion.status),
        configuredStatus: criterion.status,
        matchType: keyword.matchType || null,
        adGroupId: row.adGroup?.id ? String(row.adGroup.id) : null,
        adGroupName: row.adGroup?.name || null,
        ...metrics
      };
    });
}

export function mapGoogleSnapshotToCampaigns(snapshot, sourceAccount = {}) {
  const metricRowsByCampaign = groupBy(snapshot.metricRows || [], (row) => row.campaign?.id);
  const campaignRows = snapshot.campaignRows?.length ? snapshot.campaignRows : snapshot.metricRows || [];
  const geoLookup = buildGeoLookup(snapshot.geoTargetRows || []);

  console.log("[GOOGLE_MAPPER_GEO]", {
    geoRows: snapshot.geoRows?.length || 0,
    geoTargetRows: snapshot.geoTargetRows?.length || 0,
    geoLookupKeys: Object.keys(geoLookup).slice(0, 10)
  });

  return campaignRows.map((campaignRow) => {
    const campaignId = String(campaignRow.campaign?.id || "");
    const rows = metricRowsByCampaign[campaignId] || [];

    const first = rows[0] || campaignRow || {};
    const campaign = first.campaign || {};
    const campaignBudget = first.campaignBudget || {};

    const history = mapHistory(rows);
    const metrics = summarizeRows(rows);

    const adGroupEntities = mapAdGroupEntities(campaignId, snapshot.adGroupRows || []);
    const geoPerformance = mapGeoPerformance(campaignId, snapshot.geoRows || [], geoLookup);
    const searchTerms = mapSearchTerms(campaignId, snapshot.searchTermRows || []);
    const keywords = mapKeywords(campaignId, snapshot.keywordRows || []);

    const rawAdGroupRows = (snapshot.adGroupRows || [])
      .filter((row) => String(row.campaign?.id) === String(campaignId))
      .slice(0, 20);

    const rawGeoRows = (snapshot.geoRows || [])
      .filter((row) => String(row.campaign?.id) === String(campaignId))
      .slice(0, 40);

    const rawSearchTermRows = (snapshot.searchTermRows || [])
      .filter((row) => String(row.campaign?.id) === String(campaignId))
      .slice(0, 50);

    const rawKeywordRows = (snapshot.keywordRows || [])
      .filter((row) => String(row.campaign?.id) === String(campaignId))
      .slice(0, 50);

    return {
      externalId: "google:" + campaignId,
      platform: "Google Ads",

      sourceAccountId: sourceAccount._id || sourceAccount.id || null,
      sourceAccountName: sourceAccount.name || snapshot.account?.name || "Google Ads",
      adAccountId: sourceAccount.accountId || snapshot.account?.id || null,

      name: campaign.name || "Campaña Google Ads " + campaignId,
      objective: campaign.advertisingChannelType || "Google Ads",
      status: normalizeStatus(campaign.status),
      configuredStatus: campaign.status,

      funnelStage: "lead",
      model: campaign.advertisingChannelType || "Google Ads",

      budget: microsToMoney(campaignBudget.amountMicros),
      budgetType: campaignBudget.amountMicros ? "daily" : "none",
      dailyBudget: microsToMoney(campaignBudget.amountMicros),
      lifetimeBudget: 0,
      budgetRemaining: 0,
      bidStrategy: campaign.biddingStrategyType,

      owner: "Google Ads API",
      apps: [],
      appIds: [],

      metrics,
      history,
      leadForms: [],

      geoPerformance,
      searchTerms,
      keywords,

      platformSignals: {
        optimizationScore: toNumber(campaign.optimizationScore),
        deliveryMethod: campaignBudget.deliveryMethod || null,
        geoCount: geoPerformance.length,
        searchTermsCount: searchTerms.length,
        keywordsCount: keywords.length
      },

      rawGoogle: {
        campaign,
        campaignBudget,
        rows: rows.slice(0, 20),
        adGroupRows: rawAdGroupRows,
        geoRows: rawGeoRows,
        geoTargetRows: (snapshot.geoTargetRows || []).slice(0, 100),
        searchTermRows: rawSearchTermRows,
        keywordRows: rawKeywordRows,
        dateRange: snapshot.dateRange,
        counts: {
          rows: rows.length,
          adGroupRows: rawAdGroupRows.length,
          geoRows: geoPerformance.length,
          geoTargetRows: snapshot.geoTargetRows?.length || 0,
          searchTerms: searchTerms.length,
          keywords: keywords.length
        }
      },

      entities: [
        ...adGroupEntities,
        ...geoPerformance,
        ...searchTerms,
        ...keywords
      ]
    };
  });
}