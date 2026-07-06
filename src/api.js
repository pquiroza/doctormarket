import axios from "axios";
import { getAuth } from "firebase/auth";
import {
  firebaseClientEnabled,
  signInWithFirebase,
  signOutFromFirebase
} from "./firebaseClient.js";

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
  timeout: 45000
});

let fallbackAuthToken = null;
let activeSessionId = null;

/* ================= AUTH TOKEN HANDLING ================= */

async function getFreshFirebaseToken(forceRefresh = false) {
  if (!firebaseClientEnabled) return null;

  const auth = getAuth();
  const user = auth.currentUser;

  if (!user) return null;

  return user.getIdToken(forceRefresh);
}

api.interceptors.request.use(async (config) => {
  const freshToken = await getFreshFirebaseToken(false);

  if (freshToken) {
    config.headers.Authorization = `Bearer ${freshToken}`;
  } else if (fallbackAuthToken) {
    config.headers.Authorization = `Bearer ${fallbackAuthToken}`;
  }

  if (activeSessionId) {
    config.headers["X-Session-Id"] = activeSessionId;
  }

  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    if (
      firebaseClientEnabled &&
      error.response?.status === 401 &&
      error.response?.data?.code === "auth/id-token-expired" &&
      !originalRequest.__tokenRetried
    ) {
      originalRequest.__tokenRetried = true;

      const freshToken = await getFreshFirebaseToken(true);

      if (freshToken) {
        fallbackAuthToken = freshToken;
        originalRequest.headers.Authorization = `Bearer ${freshToken}`;
        return api(originalRequest);
      }
    }

    return Promise.reject(error);
  }
);

export function setAuthToken(token, sessionId = activeSessionId) {
  fallbackAuthToken = token || null;
  activeSessionId = sessionId || null;

  if (token) {
    api.defaults.headers.common.Authorization = `Bearer ${token}`;
  } else {
    delete api.defaults.headers.common.Authorization;
  }
}

/* ================= HELPERS ================= */

function normalizeArray(value = []) {
  if (Array.isArray(value)) return value.filter(Boolean);
  if (!value) return [];
  return String(value)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function dashboardQuery(accountIds = [], filters = {}) {
  const ids = normalizeArray(accountIds);
  const appIds = normalizeArray(filters.appIds);

  const params = {
    ...(ids.length ? { accountIds: ids.join(",") } : {}),
    ...(appIds.length ? { appIds: appIds.join(",") } : {}),
    ...(filters.since ? { since: filters.since } : {}),
    ...(filters.until ? { until: filters.until } : {})
  };

  return Object.keys(params).length ? { params } : {};
}

function normalizeDashboardParams(firstArg = {}, secondArg = {}) {
  if (Array.isArray(firstArg)) {
    const query = dashboardQuery(firstArg, secondArg);
    return query.params || {};
  }

  return firstArg || {};
}

/* ================= AUTH ================= */

export async function login(email, password) {
  if (firebaseClientEnabled) {
    const { idToken } = await signInWithFirebase(email, password);
    try {
      const response = await api.post("/auth/session", { idToken });

      setAuthToken(response.data.token, response.data.sessionId);

      return response.data;
    } catch (error) {
      await signOutFromFirebase();
      setAuthToken(null, null);
      throw error;
    }
  }

  const response = await api.post("/auth/login", { email, password });

  setAuthToken(response.data.token, response.data.sessionId);

  return response.data;
}

export async function refreshSession(token) {
  const freshToken = firebaseClientEnabled
    ? await getFreshFirebaseToken(true)
    : token;

  const response = await api.post("/auth/session", {
    idToken: freshToken || token,
    sessionId: activeSessionId
  });

  setAuthToken(response.data.token, response.data.sessionId);

  return response.data;
}

export async function logout() {
  try {
    if (fallbackAuthToken || activeSessionId) {
      await api.post("/auth/logout", { sessionId: activeSessionId });
    }
  } catch {
    // Logout should always finish locally even if the server session is already gone.
  }
  await signOutFromFirebase();
  setAuthToken(null, null);
}

/* ================= DASHBOARD ================= */

export async function loadDashboard(firstArg = {}, secondArg = {}) {
  const params = normalizeDashboardParams(firstArg, secondArg);
  const response = await api.get("/dashboard", { params });
  return response.data;
}

export async function fetchDashboard(accountIds = [], dateRange = {}) {
  const response = await loadDashboard(accountIds, dateRange);

  return response.dashboard || {
    summary: response.summary,
    campaigns: response.campaigns || [],
    recommendations: response.recommendations || [],
    audit: response.audit || []
  };
}

/* ================= CAMPAIGNS ================= */

export async function syncCampaigns(accountIds = [], dateRange = {}, appIds = []) {
  const response = await api.post("/campaigns/sync", {
    accountIds,
    appIds,
    ...dateRange
  });

  return response.data;
}

/* ================= AGENTS / RECOMMENDATIONS ================= */

export async function fetchAgentAnalysis(accountIds = [], dateRange = {}) {
  const response = await api.get(
    "/recommendations/agents",
    dashboardQuery(accountIds, dateRange)
  );

  return response.data;
}

export async function runAgentAnalysis(accountIds = [], dateRange = {}, appIds = []) {
  const response = await api.post("/recommendations/analyze", {
    accountIds,
    appIds,
    ...dateRange
  });

  return response.data;
}

export async function reviewRecommendation(id, status) {
  const response = await api.patch(`/recommendations/${id}/review`, { status });
  return response.data;
}

export async function updateRecommendation(id, payload) {
  const response = await api.patch(`/recommendations/${id}`, payload);
  return response.data;
}

export async function executeRecommendation(id) {
  const response = await api.post(`/recommendations/${id}/execute`, {});
  return response.data;
}

/* ================= CHAT ================= */

export async function askCampaignChat(payload) {
  const response = await api.post("/chat/campaigns", payload);
  return response.data;
}


/* ================= COMPANIES ================= */

export async function fetchCompanies() {
  const response = await api.get("/companies");
  return response.data;
}

export async function createCompany(payload) {
  const response = await api.post("/companies", payload);
  return response.data;
}

export async function updateCompany(id, payload) {
  const response = await api.put(`/companies/${id}`, payload);
  return response.data;
}

export async function deleteCompany(id) {
  await api.delete(`/companies/${id}`);
}

/* ================= ACCOUNTS ================= */

export async function fetchAccounts() {
  const response = await api.get("/accounts");
  return response.data;
}

export async function createAccount(payload) {
  const response = await api.post("/accounts", payload);
  return response.data;
}

export async function updateAccount(id, payload) {
  const response = await api.put(`/accounts/${id}`, payload);
  return response.data;
}

export async function testAccountConnection(id) {
  const response = await api.post(`/accounts/${id}/test`, {});
  return response.data;
}

export async function deleteAccount(id) {
  await api.delete(`/accounts/${id}`);
}

/* ================= PROFILES ================= */

export async function fetchRoles() {
  const response = await api.get("/profiles/roles");
  return response.data;
}

export async function fetchProfiles() {
  const response = await api.get("/profiles");
  return response.data;
}

export async function createProfile(payload) {
  const response = await api.post("/profiles", payload);
  return response.data;
}

export async function updateProfile(id, payload) {
  const response = await api.put(`/profiles/${id}`, payload);
  return response.data;
}

export async function deleteProfile(id) {
  await api.delete(`/profiles/${id}`);
}


export async function fetchCampaignAiAnalyses(campaignId) {
  const response = await api.get(`/ai/campaigns/${campaignId}/analyses`);
  return response.data;
}

export async function analyzeCampaignWithAi(campaignId, payload) {
  const response = await api.post(`/ai/campaigns/${campaignId}/analyze`, payload);
  return response.data;
}

export async function generateCampaignAiRecommendation(campaignId, payload = {}) {
  const response = await api.post(`/ai/campaigns/${campaignId}/recommendation`, payload);
  return response.data;
}

export async function askClaudeCampaignAdvisor(payload) {
  const { data } = await api.post("/ai/campaign-advisor", payload);
  return data;
}