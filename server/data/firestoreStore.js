import { randomUUID, createHash } from "node:crypto";
import { getFirebaseDb } from "../lib/firebaseAdmin.js";
import { buildRecommendations } from "../services/agentEngine.js";
import { getDefaultRoleForEmail, getRoleDefinition, ROLE_DEFINITIONS } from "../lib/roles.js";

function nowIso() {
  return new Date().toISOString();
}

function docToRecord(doc) {
  return { _id: doc.id, ...doc.data() };
}

function tokenPreview(token) {
  if (!token) return undefined;
  const clean = String(token).trim();
  if (!clean) return undefined;
  return clean.length <= 8 ? "****" : "****" + clean.slice(-4);
}

function redact(account) {
  const { accessToken, googleCredentials, ...safe } = account;
  return safe;
}

function normalizeIds(ids = []) {
  if (!Array.isArray(ids)) return [];
  return ids.map((id) => String(id || "").trim()).filter(Boolean);
}

function getUserCompanyIds(user = {}) {
  const ids = Array.isArray(user.companyIds) ? user.companyIds : [];
  if (user.companyId) ids.push(user.companyId);
  return [...new Set(ids.map((id) => String(id || "").trim()).filter(Boolean))];
}

function isPlatformAdmin(user = {}) {
  return user.role === "admin" || user.roleKey === "admin" || user.permissions?.includes("profiles:manage");
}

function canAccessCompany(user = {}, companyId) {
  if (!user || !Object.keys(user).length) return true;
  if (isPlatformAdmin(user)) return true;
  if (!companyId) return false;
  return getUserCompanyIds(user).includes(String(companyId));
}

function canAccessAccount(user = {}, account = {}) {
  return canAccessCompany(user, account.companyId);
}

function filterCampaignsByAccounts(campaignRows, accountIds = []) {
  const ids = normalizeIds(accountIds);
  if (!ids.length) return campaignRows.filter((campaign) => campaign.sourceAccountId);
  const allowed = new Set(ids);
  return campaignRows.filter((campaign) => allowed.has(campaign.sourceAccountId));
}

function getCampaignApps(campaign = {}) {
  const existing = Array.isArray(campaign.apps) ? campaign.apps : [];
  const fromAdsets = (campaign.rawMeta?.adsets || [])
    .map((adset) => adset.promoted_object || {})
    .map((promoted) => {
      const id = promoted.application_id || promoted.object_store_url;
      return id ? { id: String(id), name: promoted.application_id ? "App " + promoted.application_id : "App asociada" } : null;
    })
    .filter(Boolean);

  const unique = new Map();

  [...existing, ...fromAdsets].forEach((app) => {
    if (!app?.id) return;
    unique.set(String(app.id), {
      id: String(app.id),
      name: app.name || "App " + app.id
    });
  });

  return [...unique.values()];
}

function filterCampaignsByApps(campaignRows, appIds = []) {
  const ids = normalizeIds(appIds);
  if (!ids.length) return campaignRows;

  const allowed = new Set(ids);

  return campaignRows.filter((campaign) => {
    if (campaign.platform === "Google Ads") return true;
    return getCampaignApps(campaign).some((app) => allowed.has(app.id));
  });
}

function isDateInRange(date, since, until) {
  if (!date) return false;
  if (since && date < since) return false;
  if (until && date > until) return false;
  return true;
}

function summarizeHistory(history = []) {
  const totals = history.reduce(
    (acc, row) => {
      acc.spend += row.spend || 0;
      acc.impressions += row.impressions || 0;
      acc.clicks += row.clicks || 0;
      acc.leads += row.leads || 0;
      acc.conversions += row.conversions || row.leads || 0;
      acc.revenue += row.revenue || 0;
      acc.reach += row.reach || 0;
      return acc;
    },
    {
      spend: 0,
      impressions: 0,
      clicks: 0,
      leads: 0,
      conversions: 0,
      revenue: 0,
      reach: 0
    }
  );

  return {
    date: history.at(-1)?.date || new Date().toISOString().slice(0, 10),
    ...totals,
    cpl: Math.round(totals.spend / Math.max(totals.leads, 1)),
    cpa: Math.round(totals.spend / Math.max(totals.conversions, 1)),
    ctr: totals.impressions ? Number((totals.clicks / totals.impressions).toFixed(4)) : 0,
    cpc: totals.clicks ? Number((totals.spend / totals.clicks).toFixed(2)) : 0,
    cpm: totals.impressions ? Number(((totals.spend / totals.impressions) * 1000).toFixed(2)) : 0,
    reach: totals.reach,
    frequency: totals.reach ? Number((totals.impressions / totals.reach).toFixed(2)) : 0,
    conversionRate: totals.clicks ? Number((totals.leads / totals.clicks).toFixed(4)) : 0,
    roas: totals.spend ? Number((totals.revenue / totals.spend).toFixed(2)) : 0
  };
}

function filterCampaignsByDate(campaignRows, { since, until } = {}) {
  if (!since && !until) return campaignRows;

  return campaignRows.map((campaign) => {
    const history = (campaign.history || []).filter((row) => isDateInRange(row.date, since, until));

    return {
      ...campaign,
      history,
      metrics: summarizeHistory(history)
    };
  });
}

function computeSummary(campaigns, recommendations) {
  const totals = campaigns.reduce(
    (acc, campaign) => {
      acc.spend += campaign.metrics?.spend || 0;
      acc.leads += campaign.metrics?.leads || 0;
      acc.revenue += campaign.metrics?.revenue || 0;
      acc.clicks += campaign.metrics?.clicks || 0;
      return acc;
    },
    { spend: 0, leads: 0, revenue: 0, clicks: 0 }
  );

  const byPlatformMap = campaigns.reduce((acc, campaign) => {
    const platform = campaign.platform || "Sin plataforma";
    acc[platform] ||= { spend: 0, leads: 0, cpl: 0 };
    acc[platform].spend += campaign.metrics?.spend || 0;
    acc[platform].leads += campaign.metrics?.leads || 0;
    acc[platform].cpl = Math.round(acc[platform].spend / Math.max(acc[platform].leads, 1));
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

function recommendationStableId(item = {}) {
  const raw = [
    item.campaign,
    item.agentKey,
    item.category,
    item.action?.type,
    item.action?.target,
    item.title
  ]
    .filter(Boolean)
    .join("|")
    .toLowerCase();

  return createHash("sha1").update(raw || randomUUID()).digest("hex");
}

function enrichRecommendation(item = {}, campaign = {}) {
  const id = item._id || recommendationStableId(item);

  return {
    ...item,
    _id: id,
    campaign: item.campaign || campaign._id,
    campaignName: campaign.name || item.campaignName || "Sin campaña",
    sourceAccountId: campaign.sourceAccountId || item.sourceAccountId || null,
    sourceAccountName: campaign.sourceAccountName || item.sourceAccountName || null,
    appIds: campaign.appIds || campaign.apps?.map((app) => app.id).filter(Boolean) || [],
    platform: campaign.platform || item.platform,
    status: item.status || "pending"
  };
}

async function commitInChunks(db, operations = [], chunkSize = 450) {
  for (let index = 0; index < operations.length; index += chunkSize) {
    const batch = db.batch();
    operations.slice(index, index + chunkSize).forEach((operation) => operation(batch));
    await batch.commit();
  }
}

function chunkArray(items = [], size = 30) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function stableCacheKey(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  return JSON.stringify(value, Object.keys(value || {}).sort());
}

export function createFirestoreStore() {
  const db = getFirebaseDb();
  const campaigns = db.collection("campaigns");
  const recommendations = db.collection("recommendations");
  const campaignAnalyses = db.collection("campaignAiAnalyses");
  const audit = db.collection("auditLogs");
  const accounts = db.collection("integrationAccounts");
  const companies = db.collection("companies");
  const userProfiles = db.collection("userProfiles");
  const cache = new Map();
  const cacheTtl = {
    campaigns: 60 * 1000,
    campaignDoc: 60 * 1000,
    companies: 5 * 60 * 1000,
    accounts: 90 * 1000,
    accountIds: 90 * 1000,
    recommendations: 60 * 1000,
    audit: 30 * 1000,
    profiles: 60 * 1000
  };

  async function cached(namespace, key, loader, ttl = cacheTtl[namespace] || 60 * 1000) {
    const cacheKey = namespace + ":" + stableCacheKey(key || {});
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.time < ttl) return hit.value;
    const value = await loader();
    cache.set(cacheKey, { time: Date.now(), value });
    return value;
  }

  function invalidateCache(prefixes = []) {
    if (!prefixes.length) {
      cache.clear();
      return;
    }
    for (const key of cache.keys()) {
      if (prefixes.some((prefix) => key.startsWith(prefix + ":"))) cache.delete(key);
    }
  }

  async function getCampaignsRaw(options = {}) {
    const accountIds = normalizeIds(options.accountIds || []);

    return cached("campaigns", { accountIds }, async () => {
      if (accountIds.length) {
        const snapshots = await Promise.all(
          chunkArray(accountIds, 30).map((ids) => campaigns.where("sourceAccountId", "in", ids).get())
        );
        return snapshots.flatMap((snapshot) => snapshot.docs.map(docToRecord));
      }

      const snapshot = await campaigns.get();
      return snapshot.docs.map(docToRecord);
    });
  }

  async function getCompaniesRaw() {
    return cached("companies", "all", async () => {
      const snapshot = await companies.orderBy("name", "asc").get();
      return snapshot.docs.map(docToRecord);
    });
  }

  async function getAccountsRaw() {
    return cached("accounts", "all", async () => {
      const snapshot = await accounts.orderBy("createdAt", "desc").get();
      return snapshot.docs.map(docToRecord);
    });
  }

  async function getAccessibleAccountIds(user) {
    if (!user || isPlatformAdmin(user)) return null;
    const companyIds = new Set(getUserCompanyIds(user));
    if (!companyIds.size) return new Set();
    const rows = await getAccountsRaw();
    return new Set(rows
      .filter((account) => companyIds.has(String(account.companyId || "")))
      .map((account) => account._id));
  }

  async function getRecommendationsRaw(options = {}) {
    const accountIds = normalizeIds(options.accountIds || []);

    return cached("recommendations", { accountIds }, async () => {
      if (accountIds.length) {
        const snapshots = await Promise.all(
          chunkArray(accountIds, 30).map((ids) => recommendations.where("sourceAccountId", "in", ids).get())
        );
        return snapshots.flatMap((snapshot) => snapshot.docs.map(docToRecord));
      }

      const snapshot = await recommendations.get();
      return snapshot.docs.map(docToRecord);
    });
  }

  async function getCampaignDocCached(id) {
    if (!id) return null;
    return cached("campaignDoc", id, async () => {
      const campaignDoc = await campaigns.doc(id).get();
      return campaignDoc.exists ? docToRecord(campaignDoc) : null;
    }, cacheTtl.campaignDoc);
  }

  async function populateRecommendation(recommendation) {
    return {
      ...recommendation,
      campaign: await getCampaignDocCached(recommendation.campaign)
    };
  }

  async function populateRecommendations(rows = []) {
    const ids = [...new Set(rows.map((item) => item.campaign).filter(Boolean))];
    const campaignPairs = await Promise.all(ids.map(async (id) => [id, await getCampaignDocCached(id)]));
    const campaignMap = new Map(campaignPairs);

    return rows.map((recommendation) => ({
      ...recommendation,
      campaign: campaignMap.get(recommendation.campaign) || null
    }));
  }

  async function assertAccountAccess(account, user) {
    if (canAccessAccount(user, account)) return;
    const error = new Error("No tienes acceso a esta cuenta.");
    error.status = 403;
    throw error;
  }

  async function assertRecommendationAccess(recommendation, user) {
    if (!user || isPlatformAdmin(user)) return;
    const accessibleAccountIds = await getAccessibleAccountIds(user);
    if (accessibleAccountIds?.has(recommendation.sourceAccountId)) return;
    const error = new Error("No tienes acceso a esta recomendación.");
    error.status = 403;
    throw error;
  }

  async function recordAudit(payload = {}) {
    const ref = audit.doc(randomUUID());
    const now = nowIso();

    const record = {
      _id: ref.id,
      actor: "system",
      event: "activity_recorded",
      platform: "DoctorMarket",
      campaignName: "Actividad interna",
      ...payload,
      createdAt: payload.createdAt || now,
      updatedAt: payload.updatedAt || now
    };

    await ref.set(record);
    invalidateCache();
    return record;
  }

  async function replaceRecommendationsForCampaigns(campaignRows) {
    const campaignIds = new Set(campaignRows.map((campaign) => campaign._id).filter(Boolean));

    if (!campaignIds.size) return 0;

    const existing = await recommendations.get();

    const deleteOperations = existing.docs
      .map((doc) => ({ ref: doc.ref, data: docToRecord(doc) }))
      .filter(({ data }) => {
        if (!campaignIds.has(data.campaign)) return false;
        if (["approved", "executed"].includes(data.status)) return false;
        return true;
      })
      .map(({ ref }) => (batch) => batch.delete(ref));

    const generated = [];

    for (const campaign of campaignRows) {
      const rows = buildRecommendations([campaign], { includeIds: false })
        .map((item) => enrichRecommendation(item, campaign))
        .map((item) => ({
          ...item,
          createdAt: item.createdAt || nowIso(),
          updatedAt: nowIso()
        }));

      generated.push(...rows);
    }

    const writeOperations = generated.map((item) => {
      const id = item._id || recommendationStableId(item);

      return (batch) => {
        batch.set(
          recommendations.doc(id),
          {
            ...item,
            _id: id,
            updatedAt: nowIso()
          },
          { merge: true }
        );
      };
    });

    await commitInChunks(db, [...deleteOperations, ...writeOperations]);
    invalidateCache();

    return generated.length;
  }

  return {
    async seedIfEmpty() {
      return;
    },

    async recordAudit(payload) {
      return recordAudit(payload);
    },

    async startUserSession(uid, sessionId, ttlMs = 12 * 60 * 60 * 1000) {
      if (!uid || !sessionId) return null;
      const expiresAt = new Date(Date.now() + ttlMs).toISOString();
      await userProfiles.doc(uid).set({
        activeSessionId: sessionId,
        activeSessionStartedAt: nowIso(),
        activeSessionExpiresAt: expiresAt,
        updatedAt: nowIso()
      }, { merge: true });
      return { sessionId, expiresAt };
    },

    async clearUserSession(uid, sessionId) {
      if (!uid) return false;
      const ref = userProfiles.doc(uid);
      const snap = await ref.get();
      if (!snap.exists) return false;
      const profile = docToRecord(snap);
      if (sessionId && profile.activeSessionId && profile.activeSessionId !== sessionId) return false;
      await ref.set({
        activeSessionId: null,
        activeSessionStartedAt: null,
        activeSessionExpiresAt: null,
        updatedAt: nowIso()
      }, { merge: true });
      return true;
    },

    async getCampaigns({ accountIds = [], appIds = [], since, until, user } = {}) {
      const accessibleAccountIds = await getAccessibleAccountIds(user);
      const requestedAccountIds = normalizeIds(accountIds);
      const scopedAccountIds = accessibleAccountIds instanceof Set
        ? requestedAccountIds.length
          ? requestedAccountIds.filter((id) => accessibleAccountIds.has(id))
          : [...accessibleAccountIds]
        : requestedAccountIds;

      const rows = filterCampaignsByDate(
        filterCampaignsByApps(
          filterCampaignsByAccounts(await getCampaignsRaw({ accountIds: scopedAccountIds }), scopedAccountIds),
          appIds
        ),
        { since, until }
      );

      return rows.sort((a, b) => (b.metrics?.spend || 0) - (a.metrics?.spend || 0));
    },

    async getCampaignById(id, user) {
      if (!id) return null;
      const doc = await campaigns.doc(id).get();
      if (!doc.exists) return null;
      const campaign = docToRecord(doc);
      const accessibleAccountIds = await getAccessibleAccountIds(user);
      if (accessibleAccountIds instanceof Set && !accessibleAccountIds.has(campaign.sourceAccountId)) {
        const error = new Error("No tienes acceso a esta campaña.");
        error.status = 403;
        throw error;
      }
      return campaign;
    },

    async getCampaignAiAnalyses(campaignId, user) {
      await this.getCampaignById(campaignId, user);
      const snapshot = await campaignAnalyses
        .where("campaignId", "==", campaignId)
        .limit(50)
        .get();
      return snapshot.docs
        .map(docToRecord)
        .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
        .slice(0, 20);
    },

    async createCampaignAiAnalysis({ campaign, question, answer, recommendation, companyContext }, user) {
      await this.getCampaignById(campaign._id, user);
      const now = nowIso();
      const analysisRef = campaignAnalyses.doc(randomUUID());
      const recommendationId = recommendation ? randomUUID() : null;
      const recommendationRecord = recommendation ? enrichRecommendation({
        _id: recommendationId,
        campaign: campaign._id,
        campaignName: campaign.name,
        platform: campaign.platform,
        sourceAccountId: campaign.sourceAccountId,
        sourceAccountName: campaign.sourceAccountName,
        agentKey: "campaign_ai_advisor",
        agentName: "Asistente IA de campaña",
        title: recommendation.title || "Mejora sugerida por IA para " + campaign.name,
        status: "pending",
        severity: recommendation.severity || "medium",
        category: recommendation.category || "ai_campaign_improvement",
        rationale: recommendation.rationale || answer,
        expectedImpact: recommendation.expectedImpact || "Mejorar coherencia entre campaña, contexto de empresa y performance observada.",
        action: recommendation.action || {
          type: "review_campaign_changes",
          target: campaign.externalId || campaign._id,
          payload: {
            source: "campaign_ai_modal",
            sourceAccountId: campaign.sourceAccountId,
            campaignExternalId: campaign.externalId
          }
        },
        createdBy: user?.email || user?.uid || "unknown",
        createdAt: now,
        updatedAt: now
      }, campaign) : null;

      const analysisRecord = {
        _id: analysisRef.id,
        campaignId: campaign._id,
        campaignName: campaign.name,
        platform: campaign.platform,
        sourceAccountId: campaign.sourceAccountId,
        sourceAccountName: campaign.sourceAccountName,
        question,
        answer,
        recommendationId,
        companyContext,
        actor: user?.email || user?.uid || "unknown",
        createdAt: now,
        updatedAt: now
      };

      const batch = db.batch();
      batch.set(analysisRef, analysisRecord);
      if (recommendationRecord) {
        batch.set(recommendations.doc(recommendationId), recommendationRecord, { merge: true });
      }
      await batch.commit();

      await recordAudit({
        actor: user?.email || user?.uid || "unknown",
        event: recommendationRecord ? "campaign_ai_recommendation_generated" : "campaign_ai_analyzed",
        platform: campaign.platform,
        campaignName: campaign.name,
        resourceType: "campaign_ai_analysis",
        resourceId: analysisRef.id,
        sourceAccountId: campaign.sourceAccountId,
        after: {
          question,
          recommendationId,
          campaignId: campaign._id,
          company: companyContext?.nombre || null
        }
      });

      return { analysis: analysisRecord, recommendation: recommendationRecord ? await populateRecommendation(recommendationRecord) : null };
    },

    async upsertCampaigns(campaignRows) {
      if (!campaignRows.length) return { syncedCampaigns: 0 };

      const batch = db.batch();

      campaignRows.forEach((campaign) => {
        const id = campaign._id || campaign.externalId.replace(/[^a-zA-Z0-9_-]/g, "_");
        batch.set(
          campaigns.doc(id),
          {
            ...campaign,
            _id: id,
            updatedAt: nowIso()
          },
          { merge: true }
        );
      });

      await batch.commit();
      invalidateCache();

      return { syncedCampaigns: campaignRows.length };
    },

    async replacePlatformCampaigns(platform, campaignRows, sourceAccountId) {
      const existingSnapshot = sourceAccountId
        ? await campaigns.where("sourceAccountId", "==", sourceAccountId).get()
        : await campaigns.where("platform", "==", platform).get();

      const existingDocs = sourceAccountId
        ? existingSnapshot.docs.filter((doc) => docToRecord(doc).platform === platform)
        : existingSnapshot.docs;

      const incomingIds = new Set(
        campaignRows.map((campaign) => campaign._id || campaign.externalId.replace(/[^a-zA-Z0-9_-]/g, "_"))
      );

      const batch = db.batch();
      let removed = 0;

      existingDocs.forEach((doc) => {
        if (!incomingIds.has(doc.id)) {
          batch.delete(doc.ref);
          removed += 1;
        }
      });

      campaignRows.forEach((campaign) => {
        const id = campaign._id || campaign.externalId.replace(/[^a-zA-Z0-9_-]/g, "_");

        batch.set(
          campaigns.doc(id),
          {
            ...campaign,
            _id: id,
            platform,
            sourceAccountId: campaign.sourceAccountId || sourceAccountId || null,
            updatedAt: nowIso()
          },
          { merge: true }
        );
      });

      await batch.commit();
      invalidateCache();

      return {
        syncedCampaigns: campaignRows.length,
        removedCampaigns: removed
      };
    },

    async sync({ accountIds = [], appIds = [], since, until, user } = {}) {
      const campaignRows = await this.getCampaigns({
        accountIds,
        appIds,
        since,
        until,
        user
      });

      const generatedRecommendations = await replaceRecommendationsForCampaigns(campaignRows);

      console.log("[RECOMMENDATIONS_GENERATED]", {
        campaigns: campaignRows.length,
        recommendations: generatedRecommendations
      });

      return {
        syncedCampaigns: campaignRows.length,
        generatedRecommendations
      };
    },

    async getRecommendations({ accountIds = [], appIds = [], since, until, user } = {}) {
      const accessibleAccountIds = await getAccessibleAccountIds(user);
      const requestedAccountIds = normalizeIds(accountIds);
      const scopedRawAccountIds = accessibleAccountIds instanceof Set
        ? requestedAccountIds.length
          ? requestedAccountIds.filter((id) => accessibleAccountIds.has(id))
          : [...accessibleAccountIds]
        : requestedAccountIds;
      const rows = await getRecommendationsRaw({ accountIds: scopedRawAccountIds });
      const accountSet = new Set(accessibleAccountIds instanceof Set
        ? requestedAccountIds.length
          ? requestedAccountIds.filter((id) => accessibleAccountIds.has(id))
          : [...accessibleAccountIds]
        : requestedAccountIds);
      const appSet = new Set(normalizeIds(appIds));

      let filtered = rows.filter((item) => {
        if (accountSet.size && !accountSet.has(item.sourceAccountId)) return false;

        if (
          appSet.size &&
          item.platform !== "Google Ads" &&
          !(item.appIds || []).some((id) => appSet.has(id))
        ) {
          return false;
        }

        return true;
      });

      const populated = await populateRecommendations(filtered);

      return populated.sort((a, b) =>
        String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
      );
    },

    async updateRecommendation(id, payload, actor) {
      const ref = recommendations.doc(id);
      const snap = await ref.get();

      if (!snap.exists) return null;

      const current = docToRecord(snap);
      await assertRecommendationAccess(current, actor);

      if (!["pending", "rejected"].includes(current.status)) {
        const error = new Error("Solo se pueden modificar recomendaciones pendientes o rechazadas.");
        error.status = 409;
        throw error;
      }

      const updated = {
        ...current,
        title: payload.title || current.title,
        rationale: payload.rationale || current.rationale,
        expectedImpact: payload.expectedImpact || current.expectedImpact,
        severity: payload.severity || current.severity,
        category: payload.category || current.category,
        action: payload.action || current.action,
        status: "pending",
        editedBy: actor?.email || actor?.uid || "unknown",
        editedAt: nowIso(),
        updatedAt: nowIso()
      };

      await ref.set(updated, { merge: true });
      invalidateCache();

      const populated = await populateRecommendation(updated);
      const auditRef = audit.doc(randomUUID());

      await auditRef.set({
        _id: auditRef.id,
        actor: actor?.email || actor?.uid || "unknown",
        event: "recommendation_edited",
        sourceAccountId: updated.sourceAccountId || null,
        platform: updated.platform,
        campaignName: populated.campaign?.name || "Sin campaña",
        recommendation: id,
        before: {
          title: current.title,
          action: current.action
        },
        after: {
          title: updated.title,
          action: updated.action
        },
        createdAt: nowIso(),
        updatedAt: nowIso()
      });

      return populated;
    },

    async reviewRecommendation(id, status, reviewedBy) {
      const ref = recommendations.doc(id);
      const snap = await ref.get();

      if (!snap.exists) return null;

      const current = docToRecord(snap);
      const reviewer = typeof reviewedBy === "object" ? reviewedBy : { email: reviewedBy };
      const reviewerId = reviewer?.email || reviewer?.uid || "unknown";
      await assertRecommendationAccess(current, reviewer);
      const updated = {
        ...current,
        status,
        reviewedBy: reviewerId,
        reviewedAt: nowIso(),
        updatedAt: nowIso()
      };

      await ref.set(updated, { merge: true });
      invalidateCache();

      const populated = await populateRecommendation(updated);
      const auditRef = audit.doc(randomUUID());

      await auditRef.set({
        _id: auditRef.id,
        actor: reviewerId,
        event: `recommendation_${status}`,
        sourceAccountId: updated.sourceAccountId || null,
        platform: updated.platform,
        campaignName: populated.campaign?.name || "Sin campaña",
        recommendation: id,
        after: { status },
        createdAt: nowIso(),
        updatedAt: nowIso()
      });

      return populated;
    },

    async executeRecommendation(id, actor, executor) {
      const ref = recommendations.doc(id);
      const snap = await ref.get();

      if (!snap.exists) return null;

      const current = docToRecord(snap);
      const actorUser = typeof actor === "object" ? actor : { email: actor };
      const actorId = actorUser?.email || actorUser?.uid || "unknown";
      await assertRecommendationAccess(current, actorUser);

      if (current.status !== "approved") return null;

      const populated = await populateRecommendation(current);
      const accountSnap = current.sourceAccountId ? await accounts.doc(current.sourceAccountId).get() : null;
      const account = accountSnap?.exists ? docToRecord(accountSnap) : null;
      const result = await executor(populated, { account });

      const updated = {
        ...current,
        status: "executed",
        executedAt: nowIso(),
        updatedAt: nowIso()
      };

      await ref.set(updated, { merge: true });

      const auditRef = audit.doc(randomUUID());

      await auditRef.set({
        _id: auditRef.id,
        actor: actorId,
        event: "recommendation_executed",
        sourceAccountId: current.sourceAccountId || null,
        platform: current.platform,
        campaignName: populated.campaign?.name || "Sin campaña",
        recommendation: id,
        before: { status: "approved" },
        after: {
          status: "executed",
          providerResult: result
        },
        createdAt: nowIso(),
        updatedAt: nowIso()
      });

      return {
        recommendation: await populateRecommendation(updated),
        result
      };
    },

    async getAudit({ event, actor, search, limit = 100, user } = {}) {
      const maxLimit = Math.min(Number(limit) || 100, 200);
      let rows = await cached("audit", { limit: 200 }, async () => {
        const snapshot = await audit.orderBy("createdAt", "desc").limit(200).get();
        return snapshot.docs.map(docToRecord);
      }, cacheTtl.audit);

      const accessibleAccountIds = await getAccessibleAccountIds(user);
      if (accessibleAccountIds instanceof Set) {
        rows = rows.filter((item) => {
          const accountIds = [
            item.resourceType === "account" ? item.resourceId : null,
            item.sourceAccountId,
            item.before?.sourceAccountId,
            item.after?.sourceAccountId,
            ...(Array.isArray(item.after?.accountIds) ? item.after.accountIds : []),
            ...(Array.isArray(item.before?.accountIds) ? item.before.accountIds : [])
          ].filter(Boolean);
          if (!accountIds.length) return false;
          return accountIds.some((id) => accessibleAccountIds.has(String(id)));
        });
      }

      if (event && event !== "all") {
        rows = rows.filter((item) => item.event === event);
      }

      if (actor) {
        const normalizedActor = String(actor).toLowerCase();
        rows = rows.filter((item) =>
          String(item.actor || "").toLowerCase().includes(normalizedActor)
        );
      }

      if (search) {
        const normalizedSearch = String(search).toLowerCase();

        rows = rows.filter((item) =>
          [item.event, item.actor, item.platform, item.campaignName, item.resourceName]
            .filter(Boolean)
            .some((value) => String(value).toLowerCase().includes(normalizedSearch))
        );
      }

      return rows.slice(0, maxLimit);
    },

    async getSummary({ accountIds = [], appIds = [], since, until, user } = {}) {
      const campaignRows = await this.getCampaigns({
        accountIds,
        appIds,
        since,
        until,
        user
      });

      const campaignIds = new Set(campaignRows.map((campaign) => campaign._id));
      const recommendationRows = (await getRecommendationsRaw({ accountIds })).filter((item) =>
        campaignIds.has(item.campaign)
      );

      return computeSummary(campaignRows, recommendationRows);
    },

    async getAccounts({ user } = {}) {
      const [accountRows, companyRows] = await Promise.all([
        getAccountsRaw(),
        getCompaniesRaw()
      ]);
      const visibleAccounts = accountRows
        .map((account) => redact(account))
        .filter((account) => canAccessAccount(user, account));
      const visibleAccountIds = visibleAccounts.map((account) => account._id).filter(Boolean);
      const campaignRows = visibleAccountIds.length ? await getCampaignsRaw({ accountIds: visibleAccountIds }) : [];
      const companyMap = new Map(companyRows.map((company) => [company._id, company]));

      const appsByAccount = campaignRows.reduce((acc, campaign) => {
        if (!campaign.sourceAccountId) return acc;

        acc[campaign.sourceAccountId] ||= new Map();

        getCampaignApps(campaign).forEach((app) => {
          if (!app?.id) return;

          const current = acc[campaign.sourceAccountId].get(app.id) || {
            id: app.id,
            name: app.name || "App " + app.id,
            campaignCount: 0
          };

          current.campaignCount += 1;
          acc[campaign.sourceAccountId].set(app.id, current);
        });

        return acc;
      }, {});

      return visibleAccounts.map((account) => ({
        ...account,
        companyName: companyMap.get(account.companyId)?.name || "Sin empresa",
        apps: [...(appsByAccount[account._id]?.values() || [])]
      }));
    },

    async getActiveAccount(provider, user) {
      const snapshot = await accounts
        .where("provider", "==", provider)
        .where("status", "==", "active")
        .limit(1)
        .get();

      if (snapshot.empty) return null;

      const account = docToRecord(snapshot.docs[0]);
      return canAccessAccount(user, account) ? account : null;
    },

    async getAccountsByIds(ids = [], user) {
      const normalized = normalizeIds(ids);

      if (!normalized.length) return [];

      const docs = await Promise.all(normalized.map((id) => accounts.doc(id).get()));

      return docs
        .filter((doc) => doc.exists)
        .map(docToRecord)
        .filter((account) => account.status === "active")
        .filter((account) => canAccessAccount(user, account));
    },

    async deleteCampaignsWithoutAccount() {
      const snapshot = await campaigns.get();
      const batch = db.batch();
      let deleted = 0;

      snapshot.docs.forEach((doc) => {
        const campaign = docToRecord(doc);

        if (!campaign.sourceAccountId) {
          batch.delete(doc.ref);
          deleted += 1;
        }
      });

      if (deleted) await batch.commit();

      return { deleted };
    },

    async getCompanies({ user } = {}) {
      const rows = await getCompaniesRaw();
      return rows.filter((company) => canAccessCompany(user, company._id));
    },

    async createCompany(payload, user) {
      if (!payload.name) {
        const error = new Error("Nombre de empresa es obligatorio.");
        error.status = 400;
        throw error;
      }
      const ref = companies.doc(randomUUID());
      const record = {
        _id: ref.id,
        name: payload.name,
        status: payload.status || "active",
        industry: payload.industry || "",
        description: payload.description || payload.descripcion || payload.notes || "",
        notes: payload.notes || "",
        createdBy: user?.email || user?.uid || "unknown",
        updatedBy: user?.email || user?.uid || "unknown",
        createdAt: nowIso(),
        updatedAt: nowIso()
      };
      await ref.set(record);
      invalidateCache();
      await recordAudit({
        actor: user?.email || user?.uid || "unknown",
        event: "company_created",
        platform: "DoctorMarket",
        campaignName: record.name,
        resourceType: "company",
        resourceId: ref.id,
        after: record
      });
      return record;
    },

    async updateCompany(id, payload, user) {
      const ref = companies.doc(id);
      const snap = await ref.get();
      if (!snap.exists) return null;
      const existing = docToRecord(snap);
      const record = {
        ...existing,
        name: payload.name || existing.name,
        status: payload.status || existing.status || "active",
        industry: payload.industry ?? existing.industry ?? "",
        description: payload.description ?? payload.descripcion ?? existing.description ?? existing.descripcion ?? existing.notes ?? "",
        notes: payload.notes ?? existing.notes ?? "",
        updatedBy: user?.email || user?.uid || "unknown",
        updatedAt: nowIso()
      };
      await ref.set(record, { merge: true });
      await recordAudit({
        actor: user?.email || user?.uid || "unknown",
        event: "company_updated",
        platform: "DoctorMarket",
        campaignName: record.name,
        resourceType: "company",
        resourceId: id,
        before: existing,
        after: record
      });
      return record;
    },

    async deleteCompany(id, user) {
      const linkedAccounts = await accounts.where("companyId", "==", id).limit(1).get();
      if (!linkedAccounts.empty) {
        const error = new Error("No puedes eliminar una empresa con cuentas asociadas.");
        error.status = 409;
        throw error;
      }
      const ref = companies.doc(id);
      const snap = await ref.get();
      if (!snap.exists) return false;
      const existing = docToRecord(snap);
      await ref.delete();
      await recordAudit({
        actor: user?.email || user?.uid || "unknown",
        event: "company_deleted",
        platform: "DoctorMarket",
        campaignName: existing.name,
        resourceType: "company",
        resourceId: id,
        before: existing
      });
      return true;
    },

    async createAccount(payload, user) {
      const duplicate = await accounts
        .where("provider", "==", payload.provider)
        .where("accountId", "==", payload.accountId)
        .limit(1)
        .get();

      if (!duplicate.empty) {
        const error = new Error("Ya existe una cuenta con ese proveedor y Account ID.");
        error.status = 409;
        throw error;
      }

      const ref = accounts.doc(randomUUID());

      const record = {
        ...payload,
        companyId: isPlatformAdmin(user) ? payload.companyId || "" : getUserCompanyIds(user)[0] || "",
        _id: ref.id,
        tokenPreview: payload.provider === "Meta Ads" ? tokenPreview(payload.accessToken) : undefined,
        googleCredentialPreview: payload.provider === "Google Ads" ? payload.googleCredentialPreview : undefined,
        createdBy: user?.email || user?.uid || "unknown",
        updatedBy: user?.email || user?.uid || "unknown",
        createdAt: nowIso(),
        updatedAt: nowIso()
      };

      await ref.set(record);

      await recordAudit({
        actor: user?.email || user?.uid || "unknown",
        event: "account_created",
        platform: record.provider,
        campaignName: record.name,
        resourceType: "account",
        resourceId: ref.id,
        after: redact(record)
      });

      return redact(record);
    },

    async updateAccount(id, payload, user) {
      const ref = accounts.doc(id);
      const snap = await ref.get();

      if (!snap.exists) return null;

      const existing = docToRecord(snap);
      await assertAccountAccess(existing, user);

      const next = {
        ...payload,
        companyId: isPlatformAdmin(user) ? payload.companyId || existing.companyId || "" : existing.companyId || getUserCompanyIds(user)[0] || "",
        updatedBy: user?.email || user?.uid || "unknown",
        updatedAt: nowIso()
      };

      if (payload.provider === "Meta Ads") {
        if (payload.accessToken) {
          next.tokenPreview = tokenPreview(payload.accessToken);
        } else {
          delete next.accessToken;
          next.tokenPreview = existing.tokenPreview;
        }

        delete next.googleCredentials;
        delete next.googleCredentialPreview;
      }

      if (payload.provider === "Google Ads") {
        delete next.accessToken;
        delete next.tokenPreview;

        if (payload.googleCredentials) {
          next.googleCredentialPreview = payload.googleCredentialPreview;
        } else {
          delete next.googleCredentials;
          next.googleCredentialPreview = existing.googleCredentialPreview;
        }
      }

      await ref.set(next, { merge: true });
      invalidateCache();

      const updated = await ref.get();
      const updatedRecord = docToRecord(updated);

      await recordAudit({
        actor: user?.email || user?.uid || "unknown",
        event: "account_updated",
        platform: updatedRecord.provider,
        campaignName: updatedRecord.name,
        resourceType: "account",
        resourceId: id,
        before: redact(existing),
        after: redact(updatedRecord)
      });

      return redact(updatedRecord);
    },

    async deleteAccount(id, user) {
      const ref = accounts.doc(id);
      const snap = await ref.get();

      if (!snap.exists) return false;

      const existing = docToRecord(snap);
      await assertAccountAccess(existing, user);

      await ref.delete();
      invalidateCache();

      await recordAudit({
        actor: user?.email || user?.uid || "unknown",
        event: "account_deleted",
        platform: existing.provider,
        campaignName: existing.name,
        resourceType: "account",
        resourceId: id,
        before: redact(existing)
      });

      return true;
    },

    async getOrCreateUserProfile(decodedUser) {
      const uid = decodedUser.uid || decodedUser.id;
      const email = decodedUser.email || "";

      console.log("[GET_OR_CREATE_PROFILE_INPUT]", {
        uid,
        email,
        uidType: typeof uid,
        hasUid: Boolean(uid)
      });

      if (!uid || typeof uid !== "string") {
        const error = new Error("UID Firebase inválido o vacío");
        error.code = "profile/invalid-uid";
        error.status = 400;
        throw error;
      }

      const ref = userProfiles.doc(uid);

      console.log("[GET_OR_CREATE_PROFILE_REF]", {
        path: ref.path
      });

      let snap;

      try {
        snap = await ref.get();

        console.log("[GET_OR_CREATE_PROFILE_SNAPSHOT]", {
          exists: snap.exists
        });
      } catch (error) {
        console.error("[GET_OR_CREATE_PROFILE_GET_ERROR]", {
          message: error.message,
          code: error.code,
          details: error.details,
          stack: error.stack
        });

        throw error;
      }

      if (snap.exists) {
        const profile = docToRecord(snap);

        console.log("[GET_OR_CREATE_PROFILE_FOUND]", {
          uid: profile.uid,
          email: profile.email,
          role: profile.role
        });

        const role = ROLE_DEFINITIONS[profile.role]
          ? profile.role
          : getDefaultRoleForEmail(email);

        const definition = getRoleDefinition(role);

        const companyIds = normalizeIds(
          profile.companyId
            ? [profile.companyId]
            : profile.companyIds || []
        ).slice(0, 1);

        const companyRows = companyIds.length
          ? await getCompaniesRaw()
          : [];

        const companyNames = companyRows
          .filter((company) => companyIds.includes(company._id))
          .map((company) => company.name);

        return {
          ...profile,
          id: uid,
          uid,
          role,
          companyIds,
          companyId: companyIds[0] || "",
          companyNames,
          roleLabel: definition.label,
          permissions: definition.permissions
        };
      }

      console.log("[GET_OR_CREATE_PROFILE_CREATING_NEW]", {
        uid,
        email
      });

      const role = getDefaultRoleForEmail(email);
      const definition = getRoleDefinition(role);

      const record = {
        _id: uid,
        uid,
        email,
        name: decodedUser.name || email || "Usuario",
        role,
        status: "active",
        companyIds: [],
        companyId: "",
        createdAt: nowIso(),
        updatedAt: nowIso()
      };

      try {
        await ref.set(record);

        console.log("[GET_OR_CREATE_PROFILE_CREATED]", {
          uid,
          email
        });
      } catch (error) {
        console.error("[GET_OR_CREATE_PROFILE_SET_ERROR]", {
          message: error.message,
          code: error.code,
          details: error.details,
          stack: error.stack
        });

        throw error;
      }

      return {
        ...record,
        id: uid,
        companyIds: [],
        companyId: "",
        companyNames: [],
        roleLabel: definition.label,
        permissions: definition.permissions
      };
    },

    async getUserProfiles() {
      const [profileRows, companyRows] = await Promise.all([
        cached("profiles", "all", async () => {
          const snapshot = await userProfiles.orderBy("createdAt", "desc").get();
          return snapshot.docs.map(docToRecord);
        }, cacheTtl.profiles),
        getCompaniesRaw()
      ]);
      const companyMap = new Map(companyRows.map((company) => [company._id, company]));

      return profileRows.map((profile) => {
        const role = ROLE_DEFINITIONS[profile.role] ? profile.role : "agency_viewer";
        const definition = getRoleDefinition(role);
        const companyIds = normalizeIds(profile.companyId ? [profile.companyId] : profile.companyIds || []).slice(0, 1);

        return {
          ...profile,
          role,
          companyIds,
          companyId: companyIds[0] || "",
          companyNames: companyIds.map((id) => companyMap.get(id)?.name).filter(Boolean),
          roleLabel: definition.label,
          permissions: definition.permissions
        };
      });
    },

    async upsertUserProfile(payload, actor) {
      const uid = payload.uid || payload.email;

      if (!uid || !payload.email) {
        const error = new Error("Email es obligatorio para crear un perfil.");
        error.status = 400;
        throw error;
      }

      if (!ROLE_DEFINITIONS[payload.role]) {
        const error = new Error("Perfil inválido.");
        error.status = 400;
        throw error;
      }

      const ref = userProfiles.doc(uid);
      const snap = await ref.get();

      const companyIds = normalizeIds(payload.companyId ? [payload.companyId] : payload.companyIds || []).slice(0, 1);

      const record = {
        _id: uid,
        uid,
        email: payload.email,
        name: payload.name || payload.email,
        role: payload.role,
        companyIds,
        companyId: companyIds[0] || "",
        status: payload.status || "active",
        updatedBy: actor?.email || actor?.uid || "unknown",
        updatedAt: nowIso(),
        ...(snap.exists
          ? {}
          : {
            createdAt: nowIso(),
            createdBy: actor?.email || actor?.uid || "unknown"
          })
      };

      await ref.set(record, { merge: true });
      invalidateCache();

      await recordAudit({
        actor: actor?.email || actor?.uid || "unknown",
        event: snap.exists ? "profile_updated" : "profile_created",
        platform: "DoctorMarket",
        campaignName: record.email,
        resourceType: "profile",
        resourceId: uid,
        after: record
      });

      const definition = getRoleDefinition(record.role);

      const companyRows = companyIds.length ? await getCompaniesRaw() : [];
      return {
        ...record,
        companyNames: companyRows.filter((company) => companyIds.includes(company._id)).map((company) => company.name),
        roleLabel: definition.label,
        permissions: definition.permissions
      };
    },

    async deleteUserProfile(id, actor) {
      const ref = userProfiles.doc(id);
      const snap = await ref.get();

      if (!snap.exists) return false;

      const existing = docToRecord(snap);

      await ref.delete();
      invalidateCache();

      await recordAudit({
        actor: actor?.email || actor?.uid || "unknown",
        event: "profile_deleted",
        platform: "DoctorMarket",
        campaignName: existing.email || id,
        resourceType: "profile",
        resourceId: id,
        before: existing
      });

      return true;
    }
  };
}