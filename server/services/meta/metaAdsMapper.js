const LEAD_ACTION_TYPES = new Set([
  "lead",
  "onsite_conversion.lead_grouped",
  "offsite_conversion.fb_pixel_lead",
  "onsite_conversion.messaging_conversation_started_7d",
  "onsite_conversion.lead",
  "leadgen_grouped"
]);

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function normalizeStatus(status) {
  if (["ACTIVE", "ENABLED"].includes(status)) return "active";
  if (["PAUSED", "DISABLED", "ARCHIVED", "DELETED"].includes(status)) return "paused";
  return "limited";
}

function sumActionValues(actions = [], allowedTypes = LEAD_ACTION_TYPES) {
  return actions.reduce((total, action) => {
    return allowedTypes.has(action.action_type) ? total + toNumber(action.value) : total;
  }, 0);
}

function findCostPerLead(costs = []) {
  const match = costs.find((item) => LEAD_ACTION_TYPES.has(item.action_type));
  return match ? Math.round(toNumber(match.value)) : 0;
}

function metricFromInsight(row = {}) {
  const spend = toNumber(row.spend);
  const impressions = toNumber(row.impressions);
  const clicks = toNumber(row.clicks);
  const leads = sumActionValues(row.actions);
  return {
    spend: Math.round(spend),
    impressions,
    clicks,
    leads,
    cpl: findCostPerLead(row.cost_per_action_type) || Math.round(spend / Math.max(leads, 1)),
    ctr: toNumber(row.ctr) || (impressions ? Number((clicks / impressions).toFixed(4)) : 0),
    cpc: toNumber(row.cpc),
    cpm: toNumber(row.cpm),
    reach: toNumber(row.reach),
    frequency: toNumber(row.frequency),
    conversionRate: clicks ? Number((leads / clicks).toFixed(4)) : 0
  };
}

function groupBy(rows = [], key) {
  return rows.reduce((acc, row) => {
    const value = row[key];
    if (!value) return acc;
    acc[value] ||= [];
    acc[value].push(row);
    return acc;
  }, {});
}

function summarizeRows(rows = []) {
  const totals = rows.reduce((acc, row) => {
    const metric = metricFromInsight(row);
    acc.spend += metric.spend;
    acc.impressions += metric.impressions;
    acc.clicks += metric.clicks;
    acc.leads += metric.leads;
    acc.reach += metric.reach;
    return acc;
  }, { spend: 0, impressions: 0, clicks: 0, leads: 0, reach: 0 });
  return {
    ...totals,
    cpl: Math.round(totals.spend / Math.max(totals.leads, 1)),
    ctr: totals.impressions ? Number((totals.clicks / totals.impressions).toFixed(4)) : 0,
    cpc: totals.clicks ? Number((totals.spend / totals.clicks).toFixed(2)) : 0,
    cpm: totals.impressions ? Number(((totals.spend / totals.impressions) * 1000).toFixed(2)) : 0,
    frequency: totals.reach ? Number((totals.impressions / totals.reach).toFixed(2)) : 0,
    conversionRate: totals.clicks ? Number((totals.leads / totals.clicks).toFixed(4)) : 0
  };
}

function getLeadFormIdsFromCreative(creative = {}) {
  const text = JSON.stringify(creative);
  return [...text.matchAll(/lead_gen_form_id\":\"?([0-9]+)/g)].map((match) => match[1]);
}

function getAppsFromMetaObjects(campaign, adsets = [], ads = []) {
  const candidates = [];

  for (const adset of adsets) {
    const promoted = adset.promoted_object || {};
    const id = promoted.application_id || promoted.object_store_url || promoted.custom_event_type;
    if (id) {
      candidates.push({
        id: String(promoted.application_id || promoted.object_store_url || id),
        name: promoted.application_id ? "App " + promoted.application_id : "App asociada",
        source: "promoted_object",
        campaignId: campaign.id
      });
    }
  }

  for (const ad of ads) {
    const creative = ad.creative || {};
    const spec = creative.object_story_spec || {};
    const appId = spec.application_id || spec.link_data?.application_id;
    if (appId) {
      candidates.push({
        id: String(appId),
        name: "App " + appId,
        source: "creative",
        campaignId: campaign.id
      });
    }
  }

  const unique = new Map();
  candidates.forEach((app) => {
    if (!app.id) return;
    unique.set(app.id, { ...unique.get(app.id), ...app });
  });
  return [...unique.values()];
}

function summarizeInsightRows(rows) {
  const totals = rows.reduce(
    (acc, row) => {
      acc.spend += toNumber(row.spend);
      acc.impressions += toNumber(row.impressions);
      acc.clicks += toNumber(row.clicks);
      acc.reach += toNumber(row.reach);
      acc.leads += sumActionValues(row.actions);
      return acc;
    },
    { spend: 0, impressions: 0, clicks: 0, reach: 0, leads: 0 }
  );

  const lastRow = rows[rows.length - 1] || {};
  const cplFromMeta = findCostPerLead(lastRow.cost_per_action_type);
  const ctr = totals.impressions ? totals.clicks / totals.impressions : 0;
  const conversionRate = totals.clicks ? totals.leads / totals.clicks : 0;

  return {
    date: lastRow.date_stop || new Date().toISOString().slice(0, 10),
    spend: Math.round(totals.spend),
    impressions: totals.impressions,
    clicks: totals.clicks,
    leads: totals.leads,
    revenue: 0,
    cpl: cplFromMeta || Math.round(totals.spend / Math.max(totals.leads, 1)),
    ctr: Number(ctr.toFixed(4)),
    cpc: totals.clicks ? Number((totals.spend / totals.clicks).toFixed(2)) : 0,
    cpm: totals.impressions ? Number(((totals.spend / totals.impressions) * 1000).toFixed(2)) : 0,
    reach: totals.reach,
    frequency: totals.reach ? Number((totals.impressions / totals.reach).toFixed(2)) : 0,
    conversionRate: Number(conversionRate.toFixed(4))
  };
}

function mapHistory(rows) {
  return rows.map((row) => {
    const spend = toNumber(row.spend);
    const clicks = toNumber(row.clicks);
    const impressions = toNumber(row.impressions);
    const leads = sumActionValues(row.actions);

    return {
      date: row.date_stop || row.date_start,
      spend: Math.round(spend),
      impressions,
      clicks,
      leads,
      revenue: 0,
      cpl: Math.round(spend / Math.max(leads, 1)),
      ctr: toNumber(row.ctr) || (impressions ? Number((clicks / impressions).toFixed(4)) : 0),
      cpc: toNumber(row.cpc),
      cpm: toNumber(row.cpm),
      reach: toNumber(row.reach),
      frequency: toNumber(row.frequency),
      conversionRate: clicks ? Number((leads / clicks).toFixed(4)) : 0
    };
  });
}

function mapEntities(campaignId, snapshot) {
  const adInsightsByAd = groupBy(snapshot.adInsights, "ad_id");
  const adsetInsightsByAdset = groupBy(snapshot.adsetInsights, "adset_id");

  const adEntities = (snapshot.ads || [])
    .filter((ad) => ad.campaign_id === campaignId)
    .slice(0, 30)
    .map((ad) => {
      const metrics = summarizeRows(adInsightsByAd[ad.id] || []);
      const leadFormIds = getLeadFormIdsFromCreative(ad.creative);
      return {
        type: "ad",
        name: ad.name,
        externalId: ad.id,
        adsetId: ad.adset_id,
        creative: ad.creative || null,
        leadFormIds,
        status: normalizeStatus(ad.effective_status || ad.status),
        configuredStatus: ad.configured_status,
        learningSignals: { issues: ad.issues_info || [] },
        qualitySignals: {
          qualityRanking: (adInsightsByAd[ad.id] || [])[0]?.quality_ranking,
          engagementRateRanking: (adInsightsByAd[ad.id] || [])[0]?.engagement_rate_ranking,
          conversionRateRanking: (adInsightsByAd[ad.id] || [])[0]?.conversion_rate_ranking
        },
        ...metrics
      };
    });

  const adsetEntities = (snapshot.adsets || [])
    .filter((adset) => adset.campaign_id === campaignId)
    .slice(0, 30)
    .map((adset) => ({
      type: "audience",
      name: adset.name,
      externalId: adset.id,
      targeting: adset.targeting || null,
      promotedObject: adset.promoted_object || null,
      optimizationGoal: adset.optimization_goal,
      billingEvent: adset.billing_event,
      dailyBudget: Math.round(toNumber(adset.daily_budget) / 100),
      lifetimeBudget: Math.round(toNumber(adset.lifetime_budget) / 100),
      budgetRemaining: Math.round(toNumber(adset.budget_remaining) / 100),
      status: normalizeStatus(adset.effective_status || adset.status),
      configuredStatus: adset.configured_status,
      learningSignals: { learningStageInfo: adset.learning_stage_info || null, issues: adset.issues_info || [] },
      ...summarizeRows(adsetInsightsByAdset[adset.id] || [])
    }));

  const placementEntities = (snapshot.placementInsights || [])
    .filter((row) => row.campaign_id === campaignId)
    .slice(0, 50)
    .map((row) => ({
      type: "placement",
      name: [row.publisher_platform, row.platform_position].filter(Boolean).join(" / ") || "Placement",
      publisherPlatform: row.publisher_platform,
      platformPosition: row.platform_position,
      adId: row.ad_id,
      adsetId: row.adset_id,
      status: "active",
      ...metricFromInsight(row)
    }));

  return [...adsetEntities, ...adEntities, ...placementEntities];
}

export function mapMetaSnapshotToCampaigns(snapshot, sourceAccount = {}) {
  const insightsByCampaign = snapshot.insights.reduce((acc, row) => {
    const id = row.campaign_id;
    if (!id) return acc;
    acc[id] ||= [];
    acc[id].push(row);
    return acc;
  }, {});

  return snapshot.campaigns.map((campaign) => {
    const rows = insightsByCampaign[campaign.id] || [];
    const history = mapHistory(rows);
    const metrics = rows.length ? summarizeInsightRows(rows) : {
      date: new Date().toISOString().slice(0, 10),
      spend: 0,
      impressions: 0,
      clicks: 0,
      leads: 0,
      revenue: 0,
      cpl: 0,
      ctr: 0,
      conversionRate: 0
    };

    const adsets = (snapshot.adsets || []).filter((adset) => adset.campaign_id === campaign.id);
    const ads = (snapshot.ads || []).filter((ad) => ad.campaign_id === campaign.id);
    const apps = getAppsFromMetaObjects(campaign, adsets, ads);
    const leadFormIds = [...new Set(ads.flatMap((ad) => getLeadFormIdsFromCreative(ad.creative)))];
    const leadForms = (snapshot.leadForms || []).filter((form) => leadFormIds.includes(form.id));

    return {
      externalId: "meta:" + campaign.id,
      platform: "Meta Ads",
      sourceAccountId: sourceAccount._id || sourceAccount.id || null,
      sourceAccountName: sourceAccount.name || snapshot.account?.name || "Meta Ads",
      adAccountId: sourceAccount.accountId || snapshot.account?.account_id || null,
      name: campaign.name,
      objective: campaign.objective,
      status: normalizeStatus(campaign.effective_status || campaign.status),
      configuredStatus: campaign.configured_status,
      funnelStage: "lead",
      model: campaign.objective || "Meta",
      budget: Math.round(toNumber(campaign.daily_budget || campaign.lifetime_budget) / 100),
      budgetType: campaign.daily_budget ? "daily" : campaign.lifetime_budget ? "lifetime" : "none",
      dailyBudget: Math.round(toNumber(campaign.daily_budget) / 100),
      lifetimeBudget: Math.round(toNumber(campaign.lifetime_budget) / 100),
      budgetRemaining: Math.round(toNumber(campaign.budget_remaining) / 100),
      bidStrategy: campaign.bid_strategy,
      owner: "Meta Ads API",
      apps,
      appIds: apps.map((app) => app.id),
      metrics,
      history,
      leadForms,
      platformSignals: {
        campaignIssues: campaign.issues_info || [],
        adsetsLearning: adsets.map((adset) => ({ id: adset.id, name: adset.name, learningStageInfo: adset.learning_stage_info || null, issues: adset.issues_info || [] })),
        adsQuality: ads.map((ad) => ({ id: ad.id, name: ad.name, issues: ad.issues_info || [] }))
      },
      rawMeta: {
        campaign,
        adsets,
        ads,
        leadFormIds,
        leadForms,
        apps,
        counts: { adsets: adsets.length, ads: ads.length, placements: (snapshot.placementInsights || []).filter((row) => row.campaign_id === campaign.id).length }
      },
      entities: mapEntities(campaign.id, snapshot)
    };
  });
}
