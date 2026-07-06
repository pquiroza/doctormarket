import { Recommendation } from "../models/Recommendation.js";
import { randomUUID } from "node:crypto";

const CPL_LIMITS = {
  awareness: 45,
  consideration: 65,
  lead: 85,
  sale: 140
};

const CTR_LIMITS = {
  awareness: 0.009,
  consideration: 0.012,
  lead: 0.01,
  sale: 0.008
};

const DIAGNOSTIC_DEFINITIONS = [
  { key: "high_spend_low_leads", label: "Alto gasto y bajo volumen de leads" },
  { key: "cpl_over_benchmark", label: "CPL sobre benchmark" },
  { key: "low_ctr", label: "CTR bajo frente al objetivo" },
  { key: "creative_fatigue", label: "Frecuencia alta o fatiga creativa" },
  { key: "adsets_without_conversions", label: "Ad sets sin conversiones relevantes" },
  { key: "creative_winners_losers", label: "Creativos ganadores y perdedores" },
  { key: "audience_overlap_or_dispersion", label: "Audiencias duplicadas o performance dispar" },
  { key: "budget_limited_or_low_delivery", label: "Limitadas por presupuesto o bajo delivery" }
];

function ctrLimitFor(campaign) {
  return CTR_LIMITS[campaign.funnelStage] || 0.01;
}

function severityFromRatio(ratio) {
  if (ratio >= 1.7) return "high";
  if (ratio >= 1.25) return "medium";
  return "low";
}

function diagnostic(key, severity, title, detail, evidence = {}, recommendation = null) {
  const definition = DIAGNOSTIC_DEFINITIONS.find((item) => item.key === key);
  return { key, label: definition?.label || key, severity, title, detail, evidence, recommendation };
}

function dedupeKey(entity) {
  return JSON.stringify(entity?.targeting || entity?.name || "").toLowerCase();
}

function buildDiagnostics(campaigns = []) {
  const findings = [];

  for (const campaign of campaigns) {
    const metrics = campaign.metrics || {};
    const benchmark = limitFor(campaign);
    const ctrBenchmark = ctrLimitFor(campaign);
    const spend = metrics.spend || 0;
    const leads = metrics.leads || 0;
    const cpl = metrics.cpl || 0;
    const ctr = metrics.ctr || 0;
    const frequency = metrics.frequency || 0;
    const impressions = metrics.impressions || 0;
    const clicks = metrics.clicks || 0;
    const audiences = (campaign.entities || []).filter((entity) => entity.type === "audience");
    const ads = (campaign.entities || []).filter((entity) => entity.type === "ad");

    if (spend >= 200 && leads <= 2) {
      findings.push(diagnostic(
        "high_spend_low_leads",
        spend >= 500 && leads === 0 ? "high" : "medium",
        campaignName(campaign) + " concentra gasto sin volumen de leads",
        "La campana invirtio " + money(spend) + " y genero " + leads + " lead(s).",
        { campaignId: campaign._id, spend, leads },
        { type: "reduce_budget", target: campaign.externalId, payload: { budgetDeltaPercent: -20 } }
      ));
    }

    if (cpl > benchmark) {
      findings.push(diagnostic(
        "cpl_over_benchmark",
        severityFromRatio(cpl / benchmark),
        campaignName(campaign) + " supera el benchmark de CPL",
        "CPL actual " + money(cpl) + " vs benchmark " + money(benchmark) + ".",
        { campaignId: campaign._id, cpl, benchmark },
        { type: "review_budget_and_segments", target: campaign.externalId, payload: { cpl, benchmark } }
      ));
    }

    if (impressions >= 1000 && ctr > 0 && ctr < ctrBenchmark) {
      findings.push(diagnostic(
        "low_ctr",
        ctr < ctrBenchmark * 0.65 ? "high" : "medium",
        campaignName(campaign) + " tiene CTR bajo para su objetivo",
        "CTR actual " + (ctr * 100).toFixed(2) + "% vs objetivo minimo " + (ctrBenchmark * 100).toFixed(2) + "%.",
        { campaignId: campaign._id, ctr, ctrBenchmark, impressions },
        { type: "refresh_creative_angle", target: campaign.externalId, payload: { ctr, ctrBenchmark } }
      ));
    }

    if (frequency >= 3.5 && ctr < ctrBenchmark) {
      findings.push(diagnostic(
        "creative_fatigue",
        frequency >= 5 ? "high" : "medium",
        campaignName(campaign) + " muestra senales de fatiga creativa",
        "Frecuencia " + frequency.toFixed(2) + " con CTR " + (ctr * 100).toFixed(2) + "%. Conviene rotar creatividades o ampliar audiencia.",
        { campaignId: campaign._id, frequency, ctr },
        { type: "rotate_creatives", target: campaign.externalId, payload: { frequency, ctr } }
      ));
    }

    for (const audience of audiences) {
      if ((audience.spend || 0) >= 100 && (audience.leads || 0) === 0) {
        findings.push(diagnostic(
          "adsets_without_conversions",
          (audience.spend || 0) >= 250 ? "high" : "medium",
          audience.name + " no genera conversiones relevantes",
          "El ad set invirtio " + money(audience.spend) + " sin leads atribuidos.",
          { campaignId: campaign._id, adsetId: audience.externalId, spend: audience.spend },
          { type: "pause_entity", target: audience.externalId || audience.name, payload: { entityType: "adset" } }
        ));
      }
    }

    const adsWithSpend = ads.filter((ad) => (ad.spend || 0) > 0).sort((a, b) => (a.cpl || 999999) - (b.cpl || 999999));
    if (adsWithSpend.length >= 2) {
      const winner = adsWithSpend[0];
      const loser = adsWithSpend[adsWithSpend.length - 1];
      if ((winner.leads || 0) > 0 && (loser.cpl || 0) > Math.max((winner.cpl || 1) * 1.8, benchmark * 1.25)) {
        findings.push(diagnostic(
          "creative_winners_losers",
          "medium",
          "Hay creativo ganador y perdedor en " + campaignName(campaign),
          "Ganador: " + winner.name + " con CPL " + money(winner.cpl) + ". Perdedor: " + loser.name + " con CPL " + money(loser.cpl) + ".",
          { campaignId: campaign._id, winner: winner.name, loser: loser.name },
          { type: "shift_budget_to_winner", target: winner.externalId || winner.name, payload: { loser: loser.externalId || loser.name } }
        ));
      }
    }

    const audienceGroups = audiences.reduce((acc, audience) => {
      const key = dedupeKey(audience);
      acc[key] ||= [];
      acc[key].push(audience);
      return acc;
    }, {});
    for (const group of Object.values(audienceGroups)) {
      if (group.length > 1) {
        findings.push(diagnostic(
          "audience_overlap_or_dispersion",
          "medium",
          "Audiencias potencialmente duplicadas en " + campaignName(campaign),
          group.length + " ad sets comparten targeting o nombre muy similar.",
          { campaignId: campaign._id, adsets: group.map((item) => item.name) },
          { type: "merge_or_split_audiences", target: campaign.externalId, payload: { adsets: group.map((item) => item.externalId || item.name) } }
        ));
      }
    }
    if (audiences.length >= 2) {
      const sortedByCpl = audiences.filter((item) => item.spend > 0).sort((a, b) => (a.cpl || 999999) - (b.cpl || 999999));
      const best = sortedByCpl[0];
      const worst = sortedByCpl[sortedByCpl.length - 1];
      if (best && worst && best !== worst && (worst.cpl || 0) > Math.max((best.cpl || 1) * 2, benchmark * 1.4)) {
        findings.push(diagnostic(
          "audience_overlap_or_dispersion",
          "medium",
          "Performance muy dispar entre audiencias",
          best.name + " rinde a " + money(best.cpl) + " CPL y " + worst.name + " a " + money(worst.cpl) + ".",
          { campaignId: campaign._id, best: best.name, worst: worst.name },
          { type: "rebalance_audience_budget", target: campaign.externalId, payload: { best: best.externalId, worst: worst.externalId } }
        ));
      }
    }

    const campaignIssues = campaign.platformSignals?.campaignIssues || [];
    const lowDelivery = impressions < 1000 && clicks < 20 && campaign.status === "active";
    const budgetLimited = campaignIssues.length || (campaign.budgetRemaining !== undefined && campaign.budgetRemaining <= 0 && spend > 0);
    if (lowDelivery || budgetLimited) {
      findings.push(diagnostic(
        "budget_limited_or_low_delivery",
        budgetLimited ? "high" : "medium",
        campaignName(campaign) + " puede estar limitada o con bajo delivery",
        budgetLimited ? "Meta reporta incidencias o presupuesto restante agotado." : "Entrega baja: " + impressions + " impresiones y " + clicks + " clicks en el rango.",
        { campaignId: campaign._id, impressions, clicks, campaignIssues, budgetRemaining: campaign.budgetRemaining },
        { type: "review_delivery_constraints", target: campaign.externalId, payload: { lowDelivery, budgetLimited } }
      ));
    }
  }

  return DIAGNOSTIC_DEFINITIONS.map((definition) => {
    const scoped = findings.filter((finding) => finding.key === definition.key);
    return {
      ...definition,
      status: campaigns.length ? (scoped.length ? "attention" : "healthy") : "no_data",
      findings: scoped
    };
  });
}

function recommendationFromDiagnostic(finding, campaign, includeIds) {
  if (!finding.recommendation || !campaign) return null;
  return withId({
    agentKey: "diagnostic_engine",
    agentName: "Diagnostico de performance",
    campaign: campaign._id,
    platform: campaign.platform,
    status: "pending",
    severity: finding.severity === "low" ? "medium" : finding.severity,
    category: finding.key,
    title: finding.title,
    rationale: finding.detail,
    action: finding.recommendation,
    expectedImpact: "Corregir el hallazgo: " + finding.label + "."
  }, includeIds);
}


export const AGENT_DEFINITIONS = [
  {
    key: "budget_guardian",
    name: "Agente de eficiencia presupuestaria",
    focus: "Detecta gasto con CPL fuera de umbral y sugiere ajustes de presupuesto."
  },
  {
    key: "funnel_doctor",
    name: "Agente de funnel y conversion",
    focus: "Busca caidas entre clics, leads y tasa de conversion."
  },
  {
    key: "entity_auditor",
    name: "Agente de audiencias, anuncios y keywords",
    focus: "Encuentra entidades internas con consumo y bajo rendimiento."
  },
  {
    key: "search_terms_doctor",
    name: "Agente de términos de búsqueda",
    focus: "Detecta términos con gasto y sin conversiones"
  },
  {
    key: "keyword_optimizer",
    name: "Agente de keywords",
    focus: "Optimiza pujas según rendimiento"
  },
  {
    key: "geo_optimizer",
    name: "Agente de geolocalización",
    focus: "Redistribuye presupuesto por ubicación"
  },
  {
    key: "data_quality",
    name: "Agente de calidad de datos",
    focus: "Valida si hay campanas reales suficientes para decidir."
  }
];



function limitFor(campaign) {
  return CPL_LIMITS[campaign.funnelStage] || 90;
}

function money(value) {
  return "$" + Math.round(value || 0);
}

function withId(item, includeIds) {
  return includeIds ? { _id: randomUUID(), ...item } : item;
}

function campaignName(campaign) {
  return campaign.name || campaign.externalId || "Campana sin nombre";
}

function buildBudgetRecommendations(campaign, includeIds) {
  const limit = limitFor(campaign);
  const cpl = campaign.metrics?.cpl || 0;
  if (!cpl || cpl <= limit * 1.2) return [];

  return [withId({
    agentKey: "budget_guardian",
    agentName: "Agente de eficiencia presupuestaria",
    campaign: campaign._id,
    platform: campaign.platform,
    status: "pending",
    severity: cpl > limit * 1.6 ? "high" : "medium",
    category: campaign.platform === "Google Ads" ? "bidding" : "budget",
    title: "Reducir presupuesto en " + campaignName(campaign),
    rationale: "El CPL actual es " + money(cpl) + ", por encima del umbral operativo de " + money(limit) + ". La inversion sigue activa, pero la tasa de conversion no compensa el gasto.",
    action: {
      type: "reduce_budget",
      target: campaign.externalId,
      payload: { budgetDeltaPercent: -15, safetyRule: "No reducir mas de 20% diario", sourceAccountId: campaign.sourceAccountId }
    },
    expectedImpact: "Reducir gasto ineficiente mientras se revisan segmentos, creatividades o terminos de busqueda."
  }, includeIds)];
}

function buildFunnelRecommendations(campaign, includeIds) {
  const conversionRate = campaign.metrics?.conversionRate || 0;
  const clicks = campaign.metrics?.clicks || 0;
  const spend = campaign.metrics?.spend || 0;

  if (clicks < 80 || conversionRate >= 0.018 || spend < 120) return [];

  return [withId({
    agentKey: "funnel_doctor",
    agentName: "Agente de funnel y conversion",
    campaign: campaign._id,
    platform: campaign.platform,
    status: "pending",
    severity: conversionRate < 0.01 ? "high" : "medium",
    category: "conversion",
    title: "Revisar conversion post-clic en " + campaignName(campaign),
    rationale: "La campana acumula " + clicks + " clics con conversion de " + (conversionRate * 100).toFixed(1) + "%. Hay trafico, pero no se transforma en leads al ritmo esperado.",
    action: {
      type: "review_landing_or_form",
      target: campaign.externalId,
      payload: { minimumClicks: 80, conversionRate, sourceAccountId: campaign.sourceAccountId }
    },
    expectedImpact: "Mejorar calidad del funnel antes de aumentar inversion o escalar audiencias."
  }, includeIds)];
}

function buildEntityRecommendations(campaign, includeIds) {
  const limit = limitFor(campaign);
  const entities = campaign.entities || [];

  return entities
    .filter((entity) => entity.spend > 250 && (entity.cpl > limit * 1.25 || entity.conversionRate < 0.018))
    .slice(0, 3)
    .map((entity) => withId({
      agentKey: "entity_auditor",
      agentName: "Agente de audiencias, anuncios y keywords",
      campaign: campaign._id,
      platform: campaign.platform,
      status: "pending",
      severity: entity.cpl > limit * 1.7 ? "high" : "medium",
      category: entity.type === "keyword" || entity.type === "search_term" ? "keyword" : "creative",
      title: "Pausar o aislar " + entity.type.replace("_", " ") + ": " + entity.name,
      rationale: entity.name + " consume " + money(entity.spend) + " con CPL de " + money(entity.cpl) + " y conversion " + (entity.conversionRate * 100).toFixed(1) + "%. Es un foco de bajo rendimiento dentro de una campana activa.",
      action: {
        type: entity.type === "search_term" ? "add_negative_keyword" : "pause_entity",
        target: entity.name,
        payload: { entityType: entity.type, campaignExternalId: campaign.externalId, sourceAccountId: campaign.sourceAccountId }
      },
      expectedImpact: "Liberar presupuesto para audiencias, anuncios o keywords con mejor eficiencia."
    }, includeIds));
}

function summarizeAgent(key, campaigns, recommendations) {
  const definition = AGENT_DEFINITIONS.find((agent) => agent.key === key);
  const scoped = recommendations.filter((item) => item.agentKey === key);
  const high = scoped.filter((item) => item.severity === "high").length;
  const medium = scoped.filter((item) => item.severity === "medium").length;

  return {
    ...definition,
    status: campaigns.length ? (scoped.length ? "attention" : "healthy") : "no_data",
    findings: scoped.length,
    high,
    medium,
    summary: campaigns.length
      ? scoped.length
        ? scoped.length + " oportunidad(es) detectadas: " + high + " criticas y " + medium + " medias."
        : "Sin oportunidades tacticas bajo las reglas actuales."
      : "No hay campanas reales sincronizadas para analizar."
  };
}

export function analyzeCampaigns(campaigns = [], { includeIds = false } = {}) {
  const diagnostics = buildDiagnostics(campaigns);
  const diagnosticRecommendations = diagnostics.flatMap((group) => {
    return group.findings
      .map((finding) => {
        const campaign = campaigns.find((item) => item._id === finding.evidence?.campaignId);
        return recommendationFromDiagnostic(finding, campaign, includeIds);
      })
      .filter(Boolean);
  });
  const recommendations = [
    ...campaigns.flatMap((campaign) => [
      ...buildBudgetRecommendations(campaign, includeIds),
      ...buildFunnelRecommendations(campaign, includeIds),
      ...buildEntityRecommendations(campaign, includeIds),
      ...buildSearchTermRecommendations(campaign, includeIds),
      ...buildKeywordRecommendations(campaign, includeIds),
      ...buildGeoRecommendations(campaign, includeIds)
    ]),
    ...diagnosticRecommendations
  ];

  const agents = AGENT_DEFINITIONS.map((agent) => summarizeAgent(agent.key, campaigns, recommendations));

  return {
    generatedAt: new Date().toISOString(),
    campaignCount: campaigns.length,
    recommendationCount: recommendations.length,
    agents,
    diagnostics,
    recommendations
  };
}

export function buildRecommendations(campaigns, { includeIds = false } = {}) {
  return analyzeCampaigns(campaigns, { includeIds }).recommendations;
}

export async function generateRecommendations(campaigns) {
  await Recommendation.deleteMany({});
  const recommendations = buildRecommendations(campaigns);

  return Recommendation.insertMany(recommendations);
}


function buildSearchTermRecommendations(campaign, includeIds) {
  if (campaign.platform !== "Google Ads") return [];

  const terms = campaign.searchTerms || [];

  return terms
    .filter((t) => (t.spend || 0) >= 3000 && (t.leads || 0) === 0 && (t.clicks || 0) >= 10)
    .slice(0, 5)
    .map((t) =>
      withId({
        agentKey: "search_terms_doctor",
        agentName: "Agente de términos de búsqueda",
        campaign: campaign._id,
        platform: campaign.platform,
        status: "pending",
        severity: t.spend >= 10000 ? "high" : "medium",
        category: "negative_keyword",
        title: `Agregar keyword negativa: ${t.name}`,
        rationale: `${t.name} consumió ${money(t.spend)} con ${t.clicks} clicks y 0 conversiones.`,
        action: {
          type: "add_negative_keyword",
          target: t.name,
          payload: {
            campaignExternalId: campaign.externalId,
            sourceAccountId: campaign.sourceAccountId
          }
        },
        expectedImpact: "Reducir gasto en búsquedas irrelevantes."
      }, includeIds)
    );
}


function buildKeywordRecommendations(campaign, includeIds) {
  if (campaign.platform !== "Google Ads") return [];

  const keywords = campaign.keywords || [];

  return keywords
    .filter((k) => (k.clicks || 0) >= 20)
    .slice(0, 5)
    .map((k) => {
      if ((k.leads || 0) === 0 && (k.spend || 0) > 3000) {
        return withId({
          agentKey: "keyword_optimizer",
          agentName: "Agente de keywords",
          campaign: campaign._id,
          platform: campaign.platform,
          status: "pending",
          severity: "high",
          category: "keyword",
          title: `Reducir puja: ${k.name}`,
          rationale: `${k.name} tiene gasto ${money(k.spend)} sin conversiones.`,
          action: {
            type: "decrease_bid",
            target: k.name,
            payload: { bidDeltaPercent: -20 }
          },
          expectedImpact: "Reducir gasto en keywords ineficientes."
        }, includeIds);
      }

      if ((k.cpl || 0) > 0 && k.cpl < limitFor(campaign) * 0.7) {
        return withId({
          agentKey: "keyword_optimizer",
          agentName: "Agente de keywords",
          campaign: campaign._id,
          platform: campaign.platform,
          status: "pending",
          severity: "medium",
          category: "keyword",
          title: `Aumentar puja: ${k.name}`,
          rationale: `${k.name} tiene buen CPL (${money(k.cpl)}).`,
          action: {
            type: "increase_bid",
            target: k.name,
            payload: { bidDeltaPercent: 15 }
          },
          expectedImpact: "Escalar keywords rentables."
        }, includeIds);
      }

      return null;
    })
    .filter(Boolean);
}


function buildGeoRecommendations(campaign, includeIds) {
  if (campaign.platform !== "Google Ads") return [];

  const geo = campaign.geoPerformance || [];

  return geo
    .filter((g) => (g.clicks || 0) >= 10)
    .slice(0, 5)
    .map((g) => {
      if ((g.cpl || 0) > limitFor(campaign) * 1.4) {
        return withId({
          agentKey: "geo_optimizer",
          agentName: "Agente de geolocalización",
          campaign: campaign._id,
          platform: campaign.platform,
          status: "pending",
          severity: "medium",
          category: "geo",
          title: `Reducir inversión en ${g.name}`,
          rationale: `${g.name} tiene CPL alto (${money(g.cpl)}).`,
          action: {
            type: "reduce_geo_budget",
            target: g.name,
            payload: { delta: -20 }
          },
          expectedImpact: "Reducir gasto en zonas poco eficientes."
        }, includeIds);
      }

      if ((g.cpl || 0) > 0 && g.cpl < limitFor(campaign) * 0.7) {
        return withId({
          agentKey: "geo_optimizer",
          agentName: "Agente de geolocalización",
          campaign: campaign._id,
          platform: campaign.platform,
          status: "pending",
          severity: "low",
          category: "geo",
          title: `Aumentar inversión en ${g.name}`,
          rationale: `${g.name} tiene buen rendimiento (${money(g.cpl)} CPL).`,
          action: {
            type: "increase_geo_budget",
            target: g.name,
            payload: { delta: 15 }
          },
          expectedImpact: "Escalar zonas rentables."
        }, includeIds);
      }

      return null;
    })
    .filter(Boolean);
}
