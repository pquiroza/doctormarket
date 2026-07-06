import express from "express";

export const dashboardRouter = express.Router();

export const dashboardCache = new Map();
const CACHE_TTL = 60 * 1000;

export function clearDashboardCache() {
    dashboardCache.clear();
}

function splitIds(value) {
    return value
        ? String(value).split(",").map((x) => x.trim()).filter(Boolean)
        : [];
}

dashboardRouter.get("/", async (req, res) => {
    try {
        const store = req.app.locals.store;

        const since = req.query.since;
        const until = req.query.until;
        const requestedAccountIds = splitIds(req.query.accountIds);
        const appIds = splitIds(req.query.appIds);
        const cacheKey = JSON.stringify({
            user: req.user?.uid || req.user?.email || "anonymous",
            role: req.user?.role || req.user?.roleKey || "",
            companies: req.user?.companyIds || [],
            requestedAccountIds,
            appIds,
            since,
            until
        });
        const cached = dashboardCache.get(cacheKey);

        if (cached && Date.now() - cached.time < CACHE_TTL) {
            console.log("[DASHBOARD] cache HIT", {
                accounts: cached.data.accounts.length,
                campaigns: cached.data.campaigns.length
            });

            return res.json(cached.data);
        }

        const accounts = await store.getAccounts({ user: req.user });

        const validAccountIds = accounts
            .filter((a) => a.status === "active" && (a.tokenPreview || a.googleCredentialPreview))
            .map((a) => a._id);

        const allowedAccountIds = new Set(validAccountIds);
        const accountIds = requestedAccountIds.length
            ? requestedAccountIds.filter((id) => allowedAccountIds.has(id))
            : validAccountIds;

        console.log("[DASHBOARD] cache MISS", {
            totalAccounts: accounts.length,
            validAccountIds,
            requestedAccountIds,
            accountIds,
            appIds,
            since,
            until,
            user: req.user?.email || req.user?.uid
        });

        const [campaigns, recommendations, audit] = await Promise.all([
            store.getCampaigns({
                accountIds,
                appIds,
                since,
                until,
                user: req.user
            }),
            store.getRecommendations({
                accountIds,
                appIds,
                since,
                until,
                user: req.user
            }),
            store.getAudit({ limit: 50, user: req.user })
        ]);

        const data = {
            accounts,
            selectedAccountIds: accountIds,
            selectedAppIds: appIds,
            campaigns,
            recommendations,
            audit,
            summary: buildSummary(campaigns, recommendations)
        };

        console.log("[DASHBOARD] response", {
            accounts: accounts.length,
            selectedAccountIds: accountIds,
            campaigns: campaigns.length,
            recommendations: recommendations.length,
            audit: audit.length
        });

        dashboardCache.set(cacheKey, {
            time: Date.now(),
            data
        });

        res.json(data);
    } catch (error) {
        console.error("[DASHBOARD_ERROR]", {
            message: error.message,
            code: error.code,
            stack: error.stack
        });

        res.status(error.status || 500).json({
            message: error.message || "Error cargando dashboard",
            code: error.code || "DASHBOARD_ERROR"
        });
    }
});

function buildSummary(campaigns = [], recommendations = []) {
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
        acc[platform] ||= { platform, spend: 0, leads: 0, cpl: 0 };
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
        byPlatform: Object.values(byPlatformMap),
        pendingRecommendations: recommendations.filter((item) => item.status === "pending").length,
        approvedRecommendations: recommendations.filter((item) => item.status === "approved").length,
        executedRecommendations: recommendations.filter((item) => item.status === "executed").length
    };
}
