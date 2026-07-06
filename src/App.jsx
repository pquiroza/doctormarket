import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BrainCircuit,
  Check,
  CircleDollarSign,
  ClipboardCheck,
  Clock3,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  Minimize2,
  Play,
  LineChart,
  Pencil,
  Plus,
  RefreshCcw,
  Save,
  Settings,
  ShieldCheck,
  Stethoscope,
  Send,
  Target,
  Trash2,
  Users,
  X
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import { analyzeCampaignWithAi, createAccount, createCompany, createProfile, deleteAccount, deleteCompany, deleteProfile, executeRecommendation, fetchAccounts, fetchCampaignAiAnalyses, fetchCompanies, fetchProfiles, generateCampaignAiRecommendation, fetchRoles, login, logout, refreshSession, reviewRecommendation, runAgentAnalysis, setAuthToken, syncCampaigns, testAccountConnection, updateAccount, updateCompany, updateProfile, updateRecommendation } from "./api.js";
import { loadDashboard } from "./api";
import { firebaseClientEnabled } from "./firebaseClient.js";
import { askClaudeCampaignAdvisor } from "./api.js";
const currency = new Intl.NumberFormat("es-CL", {
  style: "currency",
  currency: "CLP",
  maximumFractionDigits: 0
});

function formatMoney(value) {
  return currency.format(value || 0);
}

function isoDate(date) {
  return date.toISOString().slice(0, 10);
}

function defaultDateRange() {
  const until = new Date();
  const since = new Date(until);
  since.setDate(until.getDate() - 6);
  return { since: isoDate(since), until: isoDate(until) };
}

function logAdsSyncObjects(result) {
  if (!result?.results?.length) {
    console.info("[DoctorMarket][Ads] Sin objetos de plataformas para registrar en esta sincronizacion.");
    return;
  }

  result.results.forEach((item) => {
    console.groupCollapsed("[DoctorMarket][" + item.provider + "] " + (item.account || item.adAccountId || item.accountId));
    console.log("Cuenta", {
      provider: item.provider,
      account: item.account,
      accountId: item.accountId,
      adAccountId: item.adAccountId,
      campaigns: item.campaigns
    });
    const payload = item.metaObject || item.googleObject;
    console.log("Objeto recibido desde " + item.provider, payload);
    console.table(payload?.mappedCampaigns?.map((campaign) => ({
      campaign: campaign.name,
      externalId: campaign.externalId,
      apps: (campaign.apps || []).map((app) => app.name || app.id).join(", ") || "Sin apps",
      spend: campaign.metrics?.spend || 0,
      leads: campaign.metrics?.leads || 0,
      cpl: campaign.metrics?.cpl || 0
    })) || []);
    console.groupEnd();
  });
}

function getSavedSession() {
  try {
    const savedSession = localStorage.getItem("ads-control-session");
    return savedSession ? JSON.parse(savedSession) : null;
  } catch {
    localStorage.removeItem("ads-control-session");
    return null;
  }
}

function getViewLoadingMessage(view) {
  const messages = {
    dashboard: "Preparando el reporte diario con campañas, acciones y pendientes.",
    performance: "Actualizando métricas, campañas y detalle del periodo seleccionado.",
    agents: "Ejecutando diagnósticos y preparando recomendaciones por campaña.",
    approvals: "Actualizando recomendaciones y estados de aprobación.",
    accounts: "Cargando empresas, cuentas publicitarias y usuarios asociados.",
    audit: "Consultando registros de actividad y trazabilidad.",
    recommendationDetail: "Actualizando el detalle de la recomendación seleccionada."
  };
  return messages[view] || "Cargando información de la plataforma.";
}

function ViewLoadingBanner({ message }) {
  return (
    <div className="view-loading-banner" role="status" aria-live="polite">
      <div className="loading-chart" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
      <div>
        <strong>Cargando información</strong>
        <p>{message}</p>
      </div>
    </div>
  );
}

function App() {
  const [session, setSession] = useState(getSavedSession);
  const [data, setData] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState([]);
  const [selectedAppIds, setSelectedAppIds] = useState([]);
  const [dateRange, setDateRange] = useState(defaultDateRange);
  const [syncMessage, setSyncMessage] = useState("");
  const [agentAnalysis, setAgentAnalysis] = useState(null);
  const [selectedCampaignId, setSelectedCampaignId] = useState(null);
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const initialLoadRef = useRef(false);
  const [selectedRecommendationId, setSelectedRecommendationId] = useState(null);
  const [activeView, setActiveView] = useState("dashboard");
  const [loadError, setLoadError] = useState("");
  const permissions = session?.user?.permissions || [];
  const can = (permission) => permissions.includes(permission);
  const viewCopy = {
    dashboard: { eyebrow: "Daily Report", title: "Resumen ejecutivo diario" },
    performance: { eyebrow: "Performance", title: "Detalle de campañas" },
    agents: { eyebrow: "Agentes", title: "Diagnóstico inteligente" },
    approvals: { eyebrow: "Control de cambios", title: "Aprobaciones" },
    accounts: { eyebrow: "Administración", title: "Cuentas y perfiles" },
    audit: { eyebrow: "Trazabilidad", title: "Auditoría" },
    recommendationDetail: { eyebrow: "Recomendación IA", title: "Detalle de recomendación" }
  };
  const currentViewCopy = viewCopy[activeView] || viewCopy.dashboard;

  function handleOpenRecommendation(recommendationId) {
    setSelectedRecommendationId(recommendationId);
    setActiveView("recommendationDetail");
  }


  function getSelectableAppIds(accountRows, accountIds) {
    const selected = new Set(accountIds);
    return accountRows
      .filter((account) => selected.has(account._id))
      .flatMap((account) => account.apps || [])
      .map((app) => app.id)
      .filter(Boolean)
      .filter((id, index, rows) => rows.indexOf(id) === index);
  }

  async function load(accountIds = selectedAccountIds, range = dateRange, appIds = selectedAppIds) {
    const requestedAccountIds = Array.isArray(accountIds) ? accountIds : [];
    const requestedAppIds = Array.isArray(appIds) ? appIds : [];

    const bundle = await loadDashboard({
      accountIds: requestedAccountIds.join(","),
      since: range.since,
      until: range.until,
      appIds: requestedAppIds.join(",")
    });

    console.log("[LOAD] dashboard bundle", {
      accounts: bundle.accounts?.length || 0,
      selectedAccountIds: bundle.selectedAccountIds || [],
      selectedAppIds: bundle.selectedAppIds || [],
      campaigns: bundle.campaigns?.length || bundle.dashboard?.campaigns?.length || 0
    });

    const nextAccounts = bundle.accounts || [];
    setAccounts(nextAccounts);

    const selectableIds = nextAccounts
      .filter((account) => account.status === "active" && (account.tokenPreview || account.googleCredentialPreview))
      .map((account) => account._id);

    const backendSelectedIds = Array.isArray(bundle.selectedAccountIds) ? bundle.selectedAccountIds : [];
    const normalizedAccountIds = backendSelectedIds.length
      ? backendSelectedIds
      : requestedAccountIds.filter((id) => selectableIds.includes(id)).length
        ? requestedAccountIds.filter((id) => selectableIds.includes(id))
        : selectableIds;

    const selectableAppIds = getSelectableAppIds(nextAccounts, normalizedAccountIds);

    const backendSelectedAppIds = Array.isArray(bundle.selectedAppIds) ? bundle.selectedAppIds : [];
    const normalizedAppIds = backendSelectedAppIds.length
      ? backendSelectedAppIds
      : requestedAppIds.filter((id) => selectableAppIds.includes(id)).length
        ? requestedAppIds.filter((id) => selectableAppIds.includes(id))
        : selectableAppIds;

    setSelectedAccountIds(normalizedAccountIds);
    setSelectedAppIds(normalizedAppIds);

    const analysis = bundle.analysis || {
      agents: bundle.agents || [],
      diagnostics: bundle.diagnostics || [],
      recommendations: bundle.recommendations || [],
      recommendationCount: bundle.recommendationCount || 0
    };

    const dashboardRecommendations =
      bundle.dashboard?.recommendations ||
      bundle.recommendations ||
      analysis.recommendations ||
      [];

    const dashboard = {
      ...(bundle.dashboard || {}),
      campaigns: bundle.dashboard?.campaigns || bundle.campaigns || [],
      recommendations: dashboardRecommendations,
      audit: bundle.dashboard?.audit || bundle.audit || [],
      summary: bundle.dashboard?.summary || bundle.summary || {
        totals: {},
        byPlatform: [],
        pendingRecommendations: dashboardRecommendations.filter((r) => r.status === "pending").length,
        approvedRecommendations: dashboardRecommendations.filter((r) => r.status === "approved").length,
        executedRecommendations: dashboardRecommendations.filter((r) => r.status === "executed").length
      }
    };

    analysis.recommendations = analysis.recommendations || dashboardRecommendations;
    analysis.recommendationCount = analysis.recommendationCount || dashboardRecommendations.length;

    setData(dashboard);
    setAgentAnalysis(analysis);

    setSelectedCampaignId((current) => {
      if (dashboard.campaigns?.some((campaign) => campaign._id === current)) return current;
      return dashboard.campaigns?.[0]?._id || null;
    });
  }

  useEffect(() => {
    if (!session) {
      initialLoadRef.current = false;
      return;
    }

    if (initialLoadRef.current) return;
    initialLoadRef.current = true;

    let cancelled = false;

    async function bootstrapSession() {
      setAuthToken(session.token, session.sessionId);
      setLoadError("");

      try {
        let activeSession = session;

        if (!session.profileVersion) {
          const nextSession = await refreshSession(session.token);
          activeSession = { ...nextSession, profileVersion: 1 };
          localStorage.setItem("ads-control-session", JSON.stringify(activeSession));
          if (!cancelled) setSession(activeSession);
        }

        await load(selectedAccountIds, dateRange, selectedAppIds);
      } catch (error) {
        if (cancelled) return;

        console.error("[BOOTSTRAP_ERROR]", error);

        if (error.response?.status === 401 || error.response?.status === 409) {
          await handleLogout();
          return;
        }

        initialLoadRef.current = false;
        setLoadError(error.code === "ECONNABORTED"
          ? "La carga inicial tardó demasiado. Revisa la conexión con la API y vuelve a intentar."
          : "No pudimos cargar el panel. Revisa la API o la configuración de Firebase."
        );
      }
    }

    bootstrapSession();

    return () => {
      cancelled = true;
    };
  }, [session]);

  async function handleLogin(credentials) {
    setBusy(true);
    try {
      const nextSession = await login(credentials.email, credentials.password);
      localStorage.setItem("ads-control-session", JSON.stringify(nextSession));
      initialLoadRef.current = false;
      setData(null);
      setLoadError("");
      setSession(nextSession);
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    await logout();
    initialLoadRef.current = false;
    localStorage.removeItem("ads-control-session");
    setSession(null);
    setData(null);
    setAccounts([]);
    setSelectedAccountIds([]);
    setSelectedAppIds([]);
    setSyncMessage("");
    setAgentAnalysis(null);
    setSelectedCampaignId(null);
    setCampaignModalOpen(false);
  }

  useEffect(() => {
    if (activeView === "accounts" && !can("accounts:manage") && !can("profiles:manage")) {
      setActiveView("dashboard");
    }
    if (activeView === "agents" && !can("agents:run")) {
      setActiveView("dashboard");
    }
    if (activeView === "approvals" && !can("recommendations:review") && !can("actions:execute")) {
      setActiveView("dashboard");
    }
  }, [activeView, session]);

  const selectedCampaign = useMemo(() => {
    return data?.campaigns.find((campaign) => campaign._id === selectedCampaignId);
  }, [data, selectedCampaignId]);

  async function handleSync() {
    setBusy(true);
    setSyncMessage("");
    try {
      const result = await syncCampaigns(selectedAccountIds, dateRange, selectedAppIds);
      logAdsSyncObjects(result);
      const syncErrors = result.errors || [];
      setSyncMessage(syncErrors.length
        ? "Sincronización con alertas: " + syncErrors.map((item) => item.account + ": " + (item.error?.message || item.error?.code || "error")).join(" | ")
        : result.results?.length
          ? "Datos reales sincronizados desde " + result.results.map((item) => item.account + " (" + item.campaigns + " campañas)").join(", ")
          : "No hay datos nuevos para las cuentas seleccionadas.");
      await load(selectedAccountIds, dateRange, selectedAppIds);
    } catch (error) {
      console.error("[SYNC_ERROR_FULL]", error);
      console.error("[SYNC_ERROR_RESPONSE]", error.response?.data);

      setSyncMessage(
        error.response?.data?.message ||
        error.response?.data?.code ||
        "No pudimos sincronizar las cuentas seleccionadas."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDateRangeChange(field, value) {
    const nextRange = { ...dateRange, [field]: value };
    setDateRange(nextRange);
    setSyncMessage("");
    if (!nextRange.since || !nextRange.until) return;
    setBusy(true);
    try {
      await load(selectedAccountIds, nextRange, selectedAppIds);
    } finally {
      setBusy(false);
    }
  }

  async function handleAccountSelection(accountId) {
    const nextSelectedIds = selectedAccountIds.includes(accountId)
      ? selectedAccountIds.filter((id) => id !== accountId)
      : [...selectedAccountIds, accountId];

    if (!nextSelectedIds.length) {
      setSyncMessage("Deja al menos una cuenta seleccionada para mantener Performance con datos reales.");
      return;
    }
    const selectableAppIds = getSelectableAppIds(accounts, nextSelectedIds);
    const nextSelectedAppIds = selectedAppIds.filter((id) => selectableAppIds.includes(id));
    const normalizedAppIds = nextSelectedAppIds.length ? nextSelectedAppIds : selectableAppIds;
    setSelectedAccountIds(nextSelectedIds);
    setSelectedAppIds(normalizedAppIds);
    setSyncMessage("");
    setBusy(true);
    try {
      await load(nextSelectedIds, dateRange, normalizedAppIds);
    } finally {
      setBusy(false);
    }
  }

  async function handleAppSelection(appId) {
    const nextSelectedAppIds = selectedAppIds.includes(appId)
      ? selectedAppIds.filter((id) => id !== appId)
      : [...selectedAppIds, appId];

    if (!nextSelectedAppIds.length) {
      setSyncMessage("Deja al menos una app seleccionada para mantener el filtro activo.");
      return;
    }

    setSelectedAppIds(nextSelectedAppIds);
    setSyncMessage("");
    setBusy(true);
    try {
      await load(selectedAccountIds, dateRange, nextSelectedAppIds);
    } finally {
      setBusy(false);
    }
  }

  async function handleReview(id, status) {
    setBusy(true);
    try {
      await reviewRecommendation(id, status);
      await load(selectedAccountIds, dateRange, selectedAppIds);
    } finally {
      setBusy(false);
    }
  }

  async function handleRunAgents() {
    setBusy(true);
    setSyncMessage("");
    try {
      const analysis = await runAgentAnalysis(selectedAccountIds, dateRange, selectedAppIds);
      setAgentAnalysis(analysis);
      await load(selectedAccountIds, dateRange, selectedAppIds);
      setSyncMessage(analysis.recommendationCount
        ? "Agentes ejecutados: " + analysis.recommendationCount + " sugerencia(s) generadas."
        : "Agentes ejecutados sin sugerencias nuevas para las cuentas seleccionadas.");
    } catch (error) {
      setSyncMessage(error.response?.data?.message || "No pudimos ejecutar los agentes.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateRecommendation(id, payload) {
    setBusy(true);
    try {
      await updateRecommendation(id, payload);
      await load(selectedAccountIds, dateRange, selectedAppIds);
    } finally {
      setBusy(false);
    }
  }

  async function handleExecute(id) {
    setBusy(true);
    try {
      await executeRecommendation(id);
      await load(selectedAccountIds, dateRange, selectedAppIds);
    } finally {
      setBusy(false);
    }
  }

  if (!session) {
    return <LoginScreen busy={busy} firebaseEnabled={firebaseClientEnabled} onLogin={handleLogin} />;
  }

  if (!data) {
    return (
      <main className="loading-screen">
        {loadError ? <AlertTriangle size={28} /> : <Activity className="spin" size={28} />}
        <span>{loadError || "Cargando inteligencia de campañas..."}</span>
        {loadError && (
          <div className="loading-actions">
            <button className="primary-action" onClick={() => { initialLoadRef.current = false; setLoadError(""); setSession((current) => current ? { ...current } : current); }} type="button">
              Reintentar
            </button>
            <button className="secondary-action" onClick={handleLogout} type="button">
              Volver al login
            </button>
          </div>
        )}
      </main>
    );
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <ShieldCheck size={22} />
          </div>
          <div>
            <strong>Ads Control</strong>
            <span>Inteligencia interna</span>
          </div>
        </div>
        <nav>
          <button className={activeView === "dashboard" ? "active" : ""} onClick={() => setActiveView("dashboard")}>
            <BarChart3 size={18} />Dashboard
          </button>
          <button className={activeView === "performance" ? "active" : ""} onClick={() => setActiveView("performance")}>
            <LineChart size={18} />Performance
          </button>
          {(can("accounts:manage") || can("profiles:manage")) && (
            <button className={activeView === "accounts" ? "active" : ""} onClick={() => setActiveView("accounts")}>
              <Settings size={18} />Administración
            </button>
          )}
          {can("agents:run") && <button className={activeView === "agents" ? "active" : ""} onClick={() => setActiveView("agents")}><Target size={18} />Agentes</button>}
          {(can("recommendations:review") || can("actions:execute")) && <button className={activeView === "approvals" ? "active" : ""} onClick={() => setActiveView("approvals")}><ClipboardCheck size={18} />Aprobaciones</button>}
          <button className={activeView === "audit" ? "active" : ""} onClick={() => setActiveView("audit")}><Clock3 size={18} />Auditoría</button>
        </nav>
        <button className="logout-button" onClick={handleLogout}>
          <LogOut size={18} />
          Salir
        </button>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">{currentViewCopy.eyebrow}</p>
            <h1>{currentViewCopy.title}</h1>
          </div>
          <div className="topbar-actions">
            <div className="user-chip">
              <strong>{session.user.name}</strong>
              <span>{session.user.role}</span>
            </div>
            {(can("accounts:manage") || can("profiles:manage")) && (
              <button className="secondary-action" onClick={() => setActiveView(activeView === "accounts" ? "dashboard" : "accounts")}>
                <Settings size={18} />
                {activeView === "accounts" ? "Dashboard" : "Administración"}
              </button>
            )}
            <button className="secondary-action" onClick={handleLogout}>
              <LogOut size={18} />
              Salir
            </button>
            {can("campaigns:sync") && (activeView === "dashboard" || activeView === "performance") && (
              <button className="primary-action" onClick={handleSync} disabled={busy}>
                <RefreshCcw size={18} className={busy ? "spin" : ""} />
                Sincronizar agentes
              </button>
            )}
          </div>
        </header>

        {busy && <ViewLoadingBanner message={getViewLoadingMessage(activeView)} />}

        {activeView === "accounts" && <AdminWorkspace busy={busy} can={can} campaigns={data.campaigns || []} setBusy={setBusy} />}

        {(activeView === "dashboard" || activeView === "performance") && (
          <DateRangeSelector busy={busy} dateRange={dateRange} onChange={handleDateRangeChange} />
        )}

        {(activeView === "dashboard" || activeView === "performance" || activeView === "agents" || activeView === "approvals") && (
          <AccountSelector
            accounts={accounts}
            busy={busy}
            selectedAccountIds={selectedAccountIds}
            selectedAppIds={selectedAppIds}
            syncMessage={syncMessage}
            onToggle={handleAccountSelection}
            onToggleApp={handleAppSelection}
          />
        )}


        {activeView === "agents" && (
          <AgentWorkspace
            analysis={agentAnalysis}
            busy={busy}
            campaigns={data.campaigns || []}
            can={can}
            recommendations={data.recommendations}
            onExecute={handleExecute}
            onReview={handleReview}
            onRun={handleRunAgents}
          />
        )}

        {activeView === "approvals" && (
          <ApprovalsWorkspace
            busy={busy}
            can={can}
            recommendations={data.recommendations}
            onExecute={handleExecute}
            onReview={handleReview}
            onUpdate={handleUpdateRecommendation}
          />
        )}

        {activeView === "recommendationDetail" && (
          <RecommendationDetailWorkspace
            recommendation={(data.recommendations || []).find((item) => item._id === selectedRecommendationId)}
            campaigns={data.campaigns || []}
            busy={busy}
            can={can}
            onBack={() => setActiveView("performance")}
            onExecute={handleExecute}
            onReview={handleReview}
            onUpdate={handleUpdateRecommendation}
          />
        )}

        {activeView === "audit" && <AuditWorkspace audit={data.audit} />}

        {activeView === "dashboard" && (
          <DailyReportPanel
            campaigns={data.campaigns || []}
            recommendations={data.recommendations || []}
            audit={data.audit || []}
            dateRange={dateRange}
            onOpenRecommendation={handleOpenRecommendation}
          />
        )}

        <section className={`metric-grid ${activeView !== "performance" ? "hidden" : ""}`}>
          <Metric icon={CircleDollarSign} label="Inversión" value={formatMoney(data.summary.totals.spend)} />
          <Metric icon={Target} label="Leads" value={data.summary.totals.leads} />
          <Metric icon={Activity} label="CPL promedio" value={formatMoney(data.summary.totals.cpl)} />
          <Metric
            icon={ShieldCheck}
            label="Acciones pendientes"
            value={(data.recommendations || []).filter((item) => item.status === "pending").length}
          />        </section>

        <section className={`main-grid ${activeView !== "performance" ? "hidden" : ""}`}>
          <div className="panel campaigns-panel">
            <div className="panel-header">
              <div>
                <p className="eyebrow">Performance</p>
                <h2>Campañas activas</h2>
              </div>
              <span className="count">{data.campaigns.length}</span>
            </div>

            <div className="campaign-list">
              {data.campaigns.length === 0 && <p className="empty-state">No hay campañas reales para las cuentas seleccionadas.</p>}
              {data.campaigns.map((campaign) => (
                <button
                  className={`campaign-row ${campaign._id === selectedCampaignId ? "selected" : ""}`}
                  key={campaign._id}
                  onClick={() => { setSelectedCampaignId(campaign._id); setCampaignModalOpen(true); }}
                >
                  <span className={`platform-dot ${campaign.platform.includes("Google") ? "google" : "meta"}`} />
                  <span>
                    <strong>{campaign.name}</strong>
                    <small>{campaign.sourceAccountName || campaign.platform} · {campaign.model}</small>
                  </span>
                  <span className="campaign-row-metrics">
                    <strong>{formatMoney(campaign.metrics.cpl)}</strong>
                    <small>CPL</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
          {can("ai:analyze") && (
            <DashboardAIAssistantPanel
              accountIds={selectedAccountIds}
              appIds={selectedAppIds}
              dateRange={dateRange}
              campaigns={data.campaigns || []}
              recommendations={data.recommendations || []}
            />
          )}
        </section>

        <section className={`lower-grid ${activeView !== "performance" ? "hidden" : ""}`}>
          <RecommendationReport
            recommendations={data.recommendations}
            onOpenRecommendation={handleOpenRecommendation}
          />
          <div className="panel">
            <div className="panel-header">
              <div>
                <p className="eyebrow">Reportes</p>
                <h2>Inversión y leads por plataforma</h2>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={data.summary.byPlatform}>
                <CartesianGrid strokeDasharray="3 3" stroke="#d8dee8" />
                <XAxis dataKey="platform" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="spend" fill="#0f766e" radius={[4, 4, 0, 0]} />
                <Bar dataKey="leads" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </section>
      <CampaignDetailModal campaign={selectedCampaign} canAnalyze={can("ai:analyze")} canExecute={can("actions:execute")} dateRange={dateRange} open={campaignModalOpen} recommendations={data.recommendations} onAnalysisCreated={() => load(selectedAccountIds, dateRange, selectedAppIds)} onClose={() => setCampaignModalOpen(false)} />
      <CampaignChat accountIds={selectedAccountIds} appIds={selectedAppIds} dateRange={dateRange} />
    </main>
  );
}


function getActionPayloadText(action) {
  try {
    return JSON.stringify(action?.payload || {}, null, 2);
  } catch {
    return "{}";
  }
}

function isCampaignAiRecommendation(recommendation = {}) {
  return recommendation.agentKey === "campaign_ai_advisor" || recommendation.category === "structured_campaign_improvement" || recommendation.action?.payload?.source === "campaign_ai_recommendation_button";
}

function getPublishLabel(recommendation = {}) {
  if (recommendation.platform === "Google Ads") return "Enviar a Google Ads";
  if (recommendation.platform === "Meta Ads") return "Enviar a Meta Ads";
  return "Publicar cambio";
}

function formatApprovalProposal(recommendation = {}) {
  const payload = recommendation.action?.payload || {};
  const proposal = payload.fullProposal || {};
  const campaign = proposal.estructuraCampana || payload.suggestedCampaign || {};
  const firstGroup = proposal.gruposDeAnuncios?.[0] || payload.mainAdGroup || {};
  const firstAd = firstGroup.anuncios?.[0] || {};

  if (!isCampaignAiRecommendation(recommendation) || (!proposal.resumen && !campaign.nombre && !firstGroup.nombre)) {
    return "";
  }

  const keywords = (firstGroup.keywords || [])
    .slice(0, 6)
    .map((keyword) => "- " + (keyword.termino || keyword.name || "Keyword") + (keyword.matchType ? " (" + keyword.matchType + ")" : ""));
  const negatives = (firstGroup.keywordsNegativas || []).slice(0, 6).map((item) => "- " + item);
  const headlines = (firstAd.titulos || []).slice(0, 8).map((item) => "- " + item);
  const descriptions = (firstAd.descripciones || []).slice(0, 3).map((item) => "- " + item);

  return [
    "### Diagnóstico IA",
    proposal.resumen?.diagnostico || recommendation.rationale || "Sin diagnóstico disponible.",
    "",
    "### Acción a publicar",
    "- Plataforma: " + (recommendation.platform || "Sin plataforma"),
    "- Tipo: " + (campaign.tipo || recommendation.action?.type || "Sin tipo"),
    "- Nombre sugerido: " + (campaign.nombre || recommendation.campaignName || "Sin nombre"),
    "- Estado de creación: PAUSED para revisión antes de activar inversión",
    "",
    "### Grupo principal",
    "- Nombre: " + (firstGroup.nombre || "Sin grupo sugerido"),
    "- Foco: " + (firstGroup.temaOFocus || "Sin foco"),
    "",
    keywords.length ? "### Keywords" : "",
    keywords.join("\n"),
    "",
    negatives.length ? "### Keywords negativas" : "",
    negatives.join("\n"),
    "",
    headlines.length ? "### Títulos" : "",
    headlines.join("\n"),
    "",
    descriptions.length ? "### Descripciones" : "",
    descriptions.join("\n")
  ].filter(Boolean).join("\n\n");
}

function ApprovalsWorkspace({ busy, can, recommendations, onExecute, onReview, onUpdate }) {
  const sortedRecommendations = useMemo(() => [...recommendations].sort((a, b) => {
    const statusOrder = { pending: 0, approved: 1, rejected: 2, executed: 3 };
    return Number(isCampaignAiRecommendation(b)) - Number(isCampaignAiRecommendation(a)) ||
      (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9) ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  }), [recommendations]);
  const [selectedId, setSelectedId] = useState(sortedRecommendations[0]?._id || null);
  const selected = sortedRecommendations.find((item) => item._id === selectedId) || sortedRecommendations[0] || null;
  const [form, setForm] = useState(null);
  const counts = countBy(sortedRecommendations, (item) => item.status);
  const campaignAiCount = sortedRecommendations.filter(isCampaignAiRecommendation).length;

  useEffect(() => {
    if (!selected) {
      setForm(null);
      return;
    }
    setSelectedId(selected._id);
    setForm({
      title: selected.title || "",
      rationale: selected.rationale || "",
      expectedImpact: selected.expectedImpact || "",
      severity: selected.severity || "medium",
      category: selected.category || "",
      actionType: selected.action?.type || "review",
      actionTarget: selected.action?.target || "",
      actionPayload: getActionPayloadText(selected.action)
    });
  }, [selected?._id]);

  async function submitEdit(event) {
    event.preventDefault();
    if (!selected || !form) return;
    let payload = {};
    try {
      payload = form.actionPayload.trim() ? JSON.parse(form.actionPayload) : {};
    } catch {
      alert("El payload debe ser JSON válido.");
      return;
    }

    await onUpdate(selected._id, {
      title: form.title,
      rationale: form.rationale,
      expectedImpact: form.expectedImpact,
      severity: form.severity,
      category: form.category,
      action: {
        ...(selected.action || {}),
        type: form.actionType,
        target: form.actionTarget,
        payload
      }
    });
  }

  return (
    <section className="approvals-workspace">
      <div className="approval-summary-row approval-summary-row-extended">
        <StatPill label="Pendientes" value={counts.pending || 0} />
        <StatPill label="Aprobadas" value={counts.approved || 0} />
        <StatPill label="Rechazadas" value={counts.rejected || 0} />
        <StatPill label="Publicadas" value={counts.executed || 0} />
        <StatPill label="IA campaña" value={campaignAiCount} />
      </div>

      <div className="approval-grid">
        <div className="panel approval-list-panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Bandeja</p>
              <h2>Recomendaciones IA</h2>
            </div>
            <span className="count">{sortedRecommendations.length}</span>
          </div>
          <div className="approval-list">
            {sortedRecommendations.length === 0 && <p className="empty-state">No hay recomendaciones para revisar.</p>}
            {sortedRecommendations.map((recommendation) => (
              <button className={"approval-row " + (recommendation._id === selected?._id ? "selected" : "")} key={recommendation._id} onClick={() => setSelectedId(recommendation._id)} type="button">
                <span className={"severity-dot " + recommendation.severity} />
                <span>
                  <strong>{recommendation.title}</strong>
                  <small>{recommendation.status} · {recommendation.platform || "DoctorMarket"} · {recommendation.agentName || recommendation.category}</small>
                  <span className="approval-row-tags">
                    {isCampaignAiRecommendation(recommendation) && <em>IA campaña</em>}
                    {recommendation.action?.type === "review_structured_campaign_improvement" && <em>Publicable</em>}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="panel approval-editor-panel">
          {!selected || !form ? (
            <p className="empty-state">Selecciona una recomendación para revisar.</p>
          ) : (
            <>
              <div className="panel-header">
                <div>
                  <p className="eyebrow">Revisión</p>
                  <h2>{selected.status === "approved" ? "Lista para publicar" : "Editar antes de aprobar"}</h2>
                </div>
                <span className={"approval-status " + selected.status}>{selected.status}</span>
              </div>

              <form className="approval-form" onSubmit={submitEdit}>
                <label>
                  <span>Título</span>
                  <input disabled={busy || selected.status === "executed"} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} />
                </label>
                <label>
                  <span>Explicación</span>
                  <textarea disabled={busy || selected.status === "executed"} value={form.rationale} onChange={(event) => setForm({ ...form, rationale: event.target.value })} />
                </label>
                <label>
                  <span>Impacto esperado</span>
                  <textarea disabled={busy || selected.status === "executed"} value={form.expectedImpact} onChange={(event) => setForm({ ...form, expectedImpact: event.target.value })} />
                </label>

                {isCampaignAiRecommendation(selected) && formatApprovalProposal(selected) && (
                  <div className="approval-ai-proposal">
                    <div>
                      <span>Propuesta IA de campaña</span>
                      <strong>{selected.platform === "Google Ads" ? "Lista para crear en Google Ads" : "Lista para revisión de plataforma"}</strong>
                    </div>
                    <RichAiResponse text={formatApprovalProposal(selected)} />
                  </div>
                )}

                <div className="approval-form-row">
                  <label>
                    <span>Severidad</span>
                    <select disabled={busy || selected.status === "executed"} value={form.severity} onChange={(event) => setForm({ ...form, severity: event.target.value })}>
                      <option value="high">Alta</option>
                      <option value="medium">Media</option>
                      <option value="low">Baja</option>
                    </select>
                  </label>
                  <label>
                    <span>Categoría</span>
                    <input disabled={busy || selected.status === "executed"} value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} />
                  </label>
                </div>
                <div className="approval-form-row">
                  <label>
                    <span>Acción API</span>
                    <input disabled={busy || selected.status === "executed"} value={form.actionType} onChange={(event) => setForm({ ...form, actionType: event.target.value })} />
                  </label>
                  <label>
                    <span>Target</span>
                    <input disabled={busy || selected.status === "executed"} value={form.actionTarget} onChange={(event) => setForm({ ...form, actionTarget: event.target.value })} />
                  </label>
                </div>
                <label>
                  <span>Payload JSON</span>
                  <textarea className="code-textarea" disabled={busy || selected.status === "executed"} value={form.actionPayload} onChange={(event) => setForm({ ...form, actionPayload: event.target.value })} />
                </label>

                <div className="approval-actions">
                  {selected.status !== "executed" && <button className="secondary-action" disabled={busy} type="submit"><Save size={16} /> Guardar cambios</button>}
                  {can("recommendations:review") && selected.status !== "approved" && selected.status !== "executed" && (
                    <button className="primary-action" disabled={busy} onClick={() => onReview(selected._id, "approved")} type="button"><Check size={16} /> Autorizar</button>
                  )}
                  {can("recommendations:review") && selected.status !== "rejected" && selected.status !== "executed" && (
                    <button className="secondary-action danger-action" disabled={busy} onClick={() => onReview(selected._id, "rejected")} type="button"><X size={16} /> Rechazar</button>
                  )}
                  {can("actions:execute") && selected.status === "approved" && (
                    <button className="primary-action publish-action" disabled={busy} onClick={() => onExecute(selected._id)} type="button"><Play size={16} /> {getPublishLabel(selected)}</button>
                  )}
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

const auditEventOptions = [
  ["all", "Todos"],
  ["campaigns_synced", "Sincronizaciones"],
  ["agents_analyzed", "Agentes"],
  ["recommendation_approved", "Aprobadas"],
  ["recommendation_rejected", "Rechazadas"],
  ["recommendation_edited", "Editadas"],
  ["recommendation_executed", "Publicadas"],
  ["company_created", "Empresas creadas"],
  ["company_updated", "Empresas modificadas"],
  ["company_deleted", "Empresas eliminadas"],
  ["account_created", "Cuentas creadas"],
  ["account_updated", "Cuentas modificadas"],
  ["account_deleted", "Cuentas eliminadas"],
  ["profile_created", "Perfiles creados"],
  ["profile_updated", "Perfiles modificados"],
  ["profile_deleted", "Perfiles eliminados"]
];

function getAuditEventLabel(event = "") {
  const labels = Object.fromEntries(auditEventOptions);
  return labels[event] || event.replaceAll("_", " ");
}

function getAuditEventTone(event = "") {
  if (event.includes("approved")) return "approved";
  if (event.includes("rejected") || event.includes("deleted")) return "rejected";
  if (event.includes("executed")) return "executed";
  if (event.includes("synced") || event.includes("analyzed")) return "synced";
  return "edited";
}

function formatAuditDate(value) {
  if (!value) return "Sin fecha";
  return new Date(value).toLocaleString("es-CL", { dateStyle: "medium", timeStyle: "short" });
}

function summarizeAuditEvent(item) {
  if (item.event === "campaigns_synced") {
    return (item.after?.syncedCampaigns || 0) + " campañas sincronizadas y " + (item.after?.generatedRecommendations || 0) + " recomendaciones regeneradas.";
  }
  if (item.event === "agents_analyzed") {
    return (item.after?.agents || 0) + " agentes analizaron " + (item.after?.campaigns || 0) + " campañas con " + (item.after?.diagnostics || 0) + " hallazgos.";
  }
  if (item.event?.startsWith("company_")) {
    return "Cambio administrativo sobre empresa " + (item.campaignName || item.resourceId || "sin nombre") + ".";
  }
  if (item.event?.startsWith("account_")) {
    return "Cambio administrativo sobre cuenta " + (item.campaignName || item.resourceId || "sin nombre") + ".";
  }
  if (item.event?.startsWith("profile_")) {
    return "Cambio de perfil o permisos para " + (item.campaignName || item.resourceId || "usuario") + ".";
  }
  if (item.event?.startsWith("recommendation_")) {
    return "Acción sobre recomendación IA para " + (item.campaignName || "campaña sin nombre") + ".";
  }
  return item.campaignName || "Actividad registrada en la plataforma.";
}

function AuditJsonBlock({ title, value }) {
  if (!value || (typeof value === "object" && Object.keys(value).length === 0)) return null;
  return (
    <div className="audit-json-block">
      <strong>{title}</strong>
      <pre>{JSON.stringify(value, null, 2)}</pre>
    </div>
  );
}

function AuditWorkspace({ audit }) {
  const [eventFilter, setEventFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(audit[0]?._id || null);
  const normalizedQuery = query.trim().toLowerCase();
  const filteredAudit = useMemo(() => audit.filter((item) => {
    const matchesEvent = eventFilter === "all" || item.event === eventFilter;
    const searchable = [item.event, item.actor, item.platform, item.campaignName, item.resourceName, item.resourceId]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return matchesEvent && (!normalizedQuery || searchable.includes(normalizedQuery));
  }), [audit, eventFilter, normalizedQuery]);
  const selected = filteredAudit.find((item) => item._id === selectedId) || filteredAudit[0] || null;
  const counts = countBy(audit, (item) => item.event);
  const approvalCount = (counts.recommendation_approved || 0) + (counts.recommendation_rejected || 0);
  const adminCount = Object.entries(counts).reduce((total, [event, count]) => event.startsWith("company_") || event.startsWith("account_") || event.startsWith("profile_") ? total + count : total, 0);

  useEffect(() => {
    if (!filteredAudit.length) {
      setSelectedId(null);
      return;
    }
    if (!filteredAudit.some((item) => item._id === selectedId)) {
      setSelectedId(filteredAudit[0]._id);
    }
  }, [filteredAudit, selectedId]);

  return (
    <section className="audit-workspace">
      <div className="audit-summary-grid">
        <StatPill label="Eventos" value={audit.length} />
        <StatPill label="Aprobaciones" value={approvalCount} />
        <StatPill label="Publicaciones" value={counts.recommendation_executed || 0} />
        <StatPill label="Administración" value={adminCount} />
      </div>

      <div className="audit-toolbar panel">
        <div>
          <p className="eyebrow">Registro operacional</p>
          <h2>Actividad trazable</h2>
        </div>
        <div className="audit-filters">
          <label>
            <span>Tipo</span>
            <select value={eventFilter} onChange={(event) => setEventFilter(event.target.value)}>
              {auditEventOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>
            <span>Buscar</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Actor, campaña, cuenta..." />
          </label>
        </div>
      </div>

      <div className="audit-grid">
        <div className="panel audit-timeline-panel">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Timeline</p>
              <h2>Eventos recientes</h2>
            </div>
            <span className="count">{filteredAudit.length}</span>
          </div>
          <div className="audit-event-list">
            {filteredAudit.length === 0 && <p className="empty-state">No hay eventos para los filtros seleccionados.</p>}
            {filteredAudit.map((item) => (
              <button className={"audit-event-card " + (item._id === selected?._id ? "selected" : "")} key={item._id} onClick={() => setSelectedId(item._id)} type="button">
                <span className={"audit-event-badge " + getAuditEventTone(item.event)}>{getAuditEventLabel(item.event)}</span>
                <strong>{item.campaignName || item.resourceName || "Actividad registrada"}</strong>
                <small>{summarizeAuditEvent(item)}</small>
                <em>{formatAuditDate(item.createdAt)} · {item.actor || "system"}</em>
              </button>
            ))}
          </div>
        </div>

        <div className="panel audit-detail-panel">
          {!selected ? (
            <p className="empty-state">Selecciona un evento para ver su detalle.</p>
          ) : (
            <>
              <div className="panel-header">
                <div>
                  <p className="eyebrow">Detalle</p>
                  <h2>{getAuditEventLabel(selected.event)}</h2>
                </div>
                <span className={"audit-event-badge " + getAuditEventTone(selected.event)}>{selected.platform || "DoctorMarket"}</span>
              </div>
              <div className="audit-detail-meta">
                <div><span>Actor</span><strong>{selected.actor || "system"}</strong></div>
                <div><span>Fecha</span><strong>{formatAuditDate(selected.createdAt)}</strong></div>
                <div><span>Recurso</span><strong>{selected.campaignName || selected.resourceId || "Sin recurso"}</strong></div>
                <div><span>Tipo</span><strong>{selected.resourceType || "actividad"}</strong></div>
              </div>
              <p className="audit-detail-summary">{summarizeAuditEvent(selected)}</p>
              <AuditJsonBlock title="Antes" value={selected.before} />
              <AuditJsonBlock title="Después" value={selected.after} />
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function countBy(items, keyFn) {
  return items.reduce((acc, item) => {
    const key = keyFn(item) || "Sin clasificar";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function StatPill({ label, value }) {
  return (
    <div className="stat-pill">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}


function toSafeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function dateOnly(value) {
  if (!value) return "";
  return String(value).slice(0, 10);
}

function shiftIsoDate(value, days) {
  const base = value ? new Date(value + "T12:00:00") : new Date();
  base.setDate(base.getDate() + days);
  return isoDate(base);
}

function isDateInRange(date, range = {}) {
  if (!date) return false;
  if (range.since && date < range.since) return false;
  if (range.until && date > range.until) return false;
  return true;
}

function getDailyReportDate(dateRange = {}) {
  const yesterday = shiftIsoDate(isoDate(new Date()), -1);
  if (isDateInRange(yesterday, dateRange)) return yesterday;
  return dateRange.until || yesterday;
}

function campaignDayRow(campaign = {}, reportDate) {
  const history = campaign.history || [];
  return history.find((row) => dateOnly(row.date) === reportDate) || null;
}

function campaignPreviousRows(campaign = {}, reportDate) {
  return (campaign.history || [])
    .filter((row) => dateOnly(row.date) && dateOnly(row.date) < reportDate)
    .slice(-7);
}

function averageRows(rows = []) {
  const totals = rows.reduce((acc, row) => {
    acc.spend += toSafeNumber(row.spend);
    acc.leads += toSafeNumber(row.leads);
    acc.clicks += toSafeNumber(row.clicks);
    acc.impressions += toSafeNumber(row.impressions);
    acc.frequency += toSafeNumber(row.frequency);
    return acc;
  }, { spend: 0, leads: 0, clicks: 0, impressions: 0, frequency: 0 });

  const divisor = Math.max(rows.length, 1);
  return {
    spend: totals.spend / divisor,
    leads: totals.leads / divisor,
    clicks: totals.clicks / divisor,
    impressions: totals.impressions / divisor,
    ctr: totals.impressions ? totals.clicks / totals.impressions : 0,
    cpl: totals.leads ? totals.spend / totals.leads : 0,
    cpc: totals.clicks ? totals.spend / totals.clicks : 0,
    frequency: totals.frequency / divisor
  };
}

function aggregateDailyRows(rows = []) {
  const totals = rows.reduce((acc, row) => {
    acc.spend += toSafeNumber(row?.spend);
    acc.leads += toSafeNumber(row?.leads);
    acc.clicks += toSafeNumber(row?.clicks);
    acc.impressions += toSafeNumber(row?.impressions);
    return acc;
  }, { spend: 0, leads: 0, clicks: 0, impressions: 0 });

  return {
    ...totals,
    ctr: totals.impressions ? totals.clicks / totals.impressions : 0,
    cpl: totals.leads ? totals.spend / totals.leads : 0,
    cpc: totals.clicks ? totals.spend / totals.clicks : 0
  };
}

function buildDailyReport(campaigns = [], recommendations = [], audit = [], dateRange = {}) {
  const reportDate = getDailyReportDate(dateRange);
  const campaignRows = campaigns.map((campaign) => {
    const day = campaignDayRow(campaign, reportDate);
    const previous = averageRows(campaignPreviousRows(campaign, reportDate));
    const fallback = campaign.metrics || {};
    const metrics = day || fallback;

    return {
      campaign,
      hasDailyData: Boolean(day),
      metrics: {
        spend: toSafeNumber(metrics.spend),
        leads: toSafeNumber(metrics.leads),
        clicks: toSafeNumber(metrics.clicks),
        impressions: toSafeNumber(metrics.impressions),
        ctr: toSafeNumber(metrics.ctr) || (toSafeNumber(metrics.impressions) ? toSafeNumber(metrics.clicks) / toSafeNumber(metrics.impressions) : 0),
        cpl: toSafeNumber(metrics.cpl) || (toSafeNumber(metrics.leads) ? toSafeNumber(metrics.spend) / toSafeNumber(metrics.leads) : 0),
        cpc: toSafeNumber(metrics.cpc) || (toSafeNumber(metrics.clicks) ? toSafeNumber(metrics.spend) / toSafeNumber(metrics.clicks) : 0),
        frequency: toSafeNumber(metrics.frequency)
      },
      previous
    };
  });

  const activeRows = campaignRows.filter((row) => row.metrics.spend > 0 || row.metrics.clicks > 0 || row.metrics.leads > 0);
  const totals = aggregateDailyRows(activeRows.map((row) => row.metrics));
  const previousTotals = aggregateDailyRows(campaignRows.map((row) => row.previous));

  const winners = activeRows
    .filter((row) => row.metrics.leads > 0 || (row.metrics.ctr > 0 && row.metrics.ctr >= Math.max(row.previous.ctr * 1.15, 0.01)))
    .sort((a, b) => b.metrics.leads - a.metrics.leads || a.metrics.cpl - b.metrics.cpl || b.metrics.ctr - a.metrics.ctr)
    .slice(0, 4);

  const losers = activeRows
    .filter((row) => row.metrics.spend > 0 && (row.metrics.leads === 0 || (row.previous.cpl > 0 && row.metrics.cpl > row.previous.cpl * 1.25) || (row.previous.ctr > 0 && row.metrics.ctr < row.previous.ctr * 0.75)))
    .sort((a, b) => b.metrics.spend - a.metrics.spend)
    .slice(0, 4);

  const anomalies = activeRows.flatMap((row) => {
    const items = [];
    if (row.metrics.spend > 0 && row.metrics.leads === 0) {
      items.push({ tone: "high", title: "Gasto sin leads", detail: row.campaign.name + " invirtió " + formatMoney(row.metrics.spend) + " sin conversiones registradas." });
    }
    if (row.previous.spend > 0 && row.metrics.spend > row.previous.spend * 1.6) {
      items.push({ tone: "medium", title: "Spike de inversión", detail: row.campaign.name + " gastó más de 60% sobre su promedio reciente." });
    }
    if (row.previous.ctr > 0 && row.metrics.ctr < row.previous.ctr * 0.65) {
      items.push({ tone: "medium", title: "Caída de CTR", detail: row.campaign.name + " cayó a " + formatPercent(row.metrics.ctr) + " de CTR." });
    }
    if (row.metrics.frequency >= 3.5) {
      items.push({ tone: "medium", title: "Frecuencia alta", detail: row.campaign.name + " marcó frecuencia " + compactValue(row.metrics.frequency) + "." });
    }
    return items;
  }).slice(0, 5);

  const pendingRecommendations = recommendations
    .filter((item) => item.status === "pending")
    .sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.severity] ?? 9) - ({ high: 0, medium: 1, low: 2 }[b.severity] ?? 9))
    .slice(0, 5);

  const recommendedActions = pendingRecommendations.slice(0, 3);
  const executedChanges = [
    ...recommendations.filter((item) => item.status === "executed"),
    ...audit.filter((item) => item.event === "recommendation_executed")
  ].filter((item, index, rows) => rows.findIndex((candidate) => (candidate._id || candidate.recommendation) === (item._id || item.recommendation)) === index).slice(0, 4);

  return {
    reportDate,
    activeCampaigns: activeRows.length,
    dailyCoverage: campaignRows.filter((row) => row.hasDailyData).length,
    totals,
    previousTotals,
    winners,
    losers,
    anomalies,
    recommendedActions,
    executedChanges,
    pendingRecommendations
  };
}

function DailyCampaignCard({ row, tone = "neutral" }) {
  return (
    <article className={"daily-campaign-card " + tone}>
      <div>
        <strong>{row.campaign.name}</strong>
        <span>{row.campaign.sourceAccountName || row.campaign.platform} · {row.campaign.platform}</span>
      </div>
      <div className="daily-campaign-metrics">
        <span>{formatMoney(row.metrics.spend)}</span>
        <span>{row.metrics.leads} leads</span>
        <span>{formatPercent(row.metrics.ctr)}</span>
      </div>
    </article>
  );
}

function DailyReportPanel({ campaigns = [], recommendations = [], audit = [], dateRange = {}, onOpenRecommendation }) {
  const report = useMemo(() => buildDailyReport(campaigns, recommendations, audit, dateRange), [campaigns, recommendations, audit, dateRange]);
  const spendDelta = report.previousTotals.spend ? (report.totals.spend - report.previousTotals.spend) / report.previousTotals.spend : 0;
  const leadsDelta = report.previousTotals.leads ? (report.totals.leads - report.previousTotals.leads) / report.previousTotals.leads : 0;

  return (
    <section className="daily-report-panel panel">
      <div className="panel-header daily-report-header">
        <div>
          <p className="eyebrow">13.1 Daily Report</p>
          <h2>Resumen diario de performance</h2>
          <span>Día reportado: {report.reportDate} · {report.dailyCoverage}/{campaigns.length} campañas con detalle diario</span>
        </div>
        <div className="daily-report-status">
          <strong>{report.anomalies.length}</strong>
          <span>Anomalías</span>
        </div>
      </div>

      <div className="daily-report-summary">
        <div>
          <span>Qué pasó ayer</span>
          <strong>{formatMoney(report.totals.spend)} invertidos · {report.totals.leads} leads · CPL {formatMoney(report.totals.cpl)}</strong>
          <small>Inversión {formatPercent(spendDelta)} vs promedio reciente · Leads {formatPercent(leadsDelta)} vs promedio reciente</small>
        </div>
        <StatPill label="Campañas activas" value={report.activeCampaigns} />
        <StatPill label="CTR" value={formatPercent(report.totals.ctr)} />
        <StatPill label="Pendiente aprobación" value={report.pendingRecommendations.length} />
      </div>

      <div className="daily-report-grid">
        <div className="daily-report-section">
          <div className="daily-section-title"><Check size={16} /><strong>Campañas que ganaron</strong></div>
          {report.winners.length === 0 && <p className="empty-state">Sin ganadoras claras para el día reportado.</p>}
          {report.winners.map((row) => <DailyCampaignCard key={row.campaign._id} row={row} tone="winner" />)}
        </div>

        <div className="daily-report-section">
          <div className="daily-section-title"><AlertTriangle size={16} /><strong>Campañas que perdieron</strong></div>
          {report.losers.length === 0 && <p className="empty-state">No hay pérdidas críticas detectadas.</p>}
          {report.losers.map((row) => <DailyCampaignCard key={row.campaign._id} row={row} tone="loser" />)}
        </div>

        <div className="daily-report-section">
          <div className="daily-section-title"><Activity size={16} /><strong>Anomalías detectadas</strong></div>
          {report.anomalies.length === 0 && <p className="empty-state">Sin anomalías relevantes.</p>}
          {report.anomalies.map((item, index) => (
            <article className={"daily-alert " + item.tone} key={item.title + index}>
              <strong>{item.title}</strong>
              <span>{item.detail}</span>
            </article>
          ))}
        </div>

        <div className="daily-report-section">
          <div className="daily-section-title"><BrainCircuit size={16} /><strong>Acciones recomendadas</strong></div>
          {report.recommendedActions.length === 0 && <p className="empty-state">Sin recomendaciones nuevas.</p>}
          {report.recommendedActions.map((item) => (
            <button className="daily-recommendation-row" key={item._id} type="button" onClick={() => onOpenRecommendation?.(item._id)}>
              <span className={"severity-dot " + (item.severity || "medium")} />
              <span>
                <strong>{item.title}</strong>
                <small>{item.platform || "DoctorMarket"} · {item.agentName || item.category}</small>
              </span>
            </button>
          ))}
        </div>

        <div className="daily-report-section">
          <div className="daily-section-title"><Play size={16} /><strong>Cambios ejecutados</strong></div>
          {report.executedChanges.length === 0 && <p className="empty-state">No hay cambios ejecutados registrados.</p>}
          {report.executedChanges.map((item) => (
            <article className="daily-change-row" key={item._id || item.recommendation}>
              <strong>{item.title || item.campaignName || summarizeAuditEvent(item)}</strong>
              <span>{item.platform || "DoctorMarket"} · {dateOnly(item.executedAt || item.createdAt) || "sin fecha"}</span>
            </article>
          ))}
        </div>

        <div className="daily-report-section approval-focus">
          <div className="daily-section-title"><ClipboardCheck size={16} /><strong>Requiere aprobación</strong></div>
          {report.pendingRecommendations.length === 0 && <p className="empty-state">No hay acciones esperando aprobación.</p>}
          {report.pendingRecommendations.map((item) => (
            <button className="daily-recommendation-row" key={item._id} type="button" onClick={() => onOpenRecommendation?.(item._id)}>
              <span className={"severity-dot " + (item.severity || "medium")} />
              <span>
                <strong>{item.title}</strong>
                <small>{item.status} · {getPublishLabel(item)}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function formatInlineText(text = "") {
  const parts = String(text).split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return <span key={index}>{part}</span>;
  });
}

function normalizeAiText(text = "") {
  return String(text || "")
    .replace(/\r/g, "")
    .replace(/\s+(#{2,4}\s+)/g, "\n\n$1")
    .replace(/\s+(\*\*[^*]+\*\*)/g, "\n\n$1")
    .replace(/\s+(-\s+(?=[A-ZÁÉÍÓÚÑ0-9]))/g, "\n$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function getRichAiBlocks(text = "") {
  const lines = normalizeAiText(text).split("\n").map((line) => line.trim()).filter(Boolean);
  const blocks = [];
  let paragraph = [];
  let list = [];

  function flushParagraph() {
    if (!paragraph.length) return;
    blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  }

  function flushList() {
    if (!list.length) return;
    blocks.push({ type: "list", items: list });
    list = [];
  }

  lines.forEach((line) => {
    const heading = line.match(/^#{1,4}\s+(.+)$/);
    const strongHeading = line.match(/^\*\*([^*]+)\*\*$/);
    const listItem = line.match(/^[-*•]\s+(.+)$/) || line.match(/^[0-9]+[.)]\s+(.+)$/);

    if (heading || strongHeading) {
      flushParagraph();
      flushList();
      blocks.push({ type: "heading", text: (heading?.[1] || strongHeading?.[1] || "").trim() });
      return;
    }

    if (listItem) {
      flushParagraph();
      list.push(listItem[1].trim());
      return;
    }

    flushList();
    paragraph.push(line);
  });

  flushParagraph();
  flushList();
  return blocks;
}

function RichAiResponse({ text }) {
  const blocks = getRichAiBlocks(text);

  if (!blocks.length) return null;

  return (
    <div className="rich-ai-response">
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          return <h4 key={index}>{formatInlineText(block.text)}</h4>;
        }

        if (block.type === "list") {
          return (
            <ul key={index}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{formatInlineText(item)}</li>
              ))}
            </ul>
          );
        }

        return <p key={index}>{formatInlineText(block.text)}</p>;
      })}
    </div>
  );
}

function PerformanceAgentsPanel({ analysis, busy, canRunAgents, onOpenAgents, onRun, recommendations = [] }) {
  const agents = analysis?.agents || [];
  const diagnostics = analysis?.diagnostics || [];

  const visibleRecommendations = [...recommendations]
    .filter((item) => item.status !== "rejected")
    .sort((a, b) => {
      const severityOrder = { high: 0, medium: 1, low: 2 };
      return (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9);
    });

  const pending = visibleRecommendations.filter((item) => item.status === "pending").length;
  const high = visibleRecommendations.filter((item) => item.severity === "high").length;
  const medium = visibleRecommendations.filter((item) => item.severity === "medium").length;

  const topRecommendations = visibleRecommendations.slice(0, 3);
  const topCategory = Object.entries(
    countBy(visibleRecommendations, (item) => item.category || item.agentName || "Sin categoría")
  ).sort((a, b) => b[1] - a[1])[0];

  const summaryText = visibleRecommendations.length
    ? `La IA detectó ${visibleRecommendations.length} oportunidad(es), con ${high} críticas y ${medium} medias. El foco principal está en ${topCategory?.[0] || "optimización de campañas"}.`
    : "Aún no hay recomendaciones generadas para las cuentas y fechas seleccionadas.";

  return (
    <div className="panel performance-agents-panel ai-insight-panel">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Asistente IA</p>
          <h2>Diagnóstico táctico</h2>
        </div>
        <BrainCircuit size={20} />
      </div>

      <div className="agent-summary-grid">
        <StatPill label="Críticas" value={high} />
        <StatPill label="Medias" value={medium} />
        <StatPill label="Pendientes" value={pending} />
      </div>

      <div className="ai-summary-box">
        <strong>Lectura ejecutiva</strong>
        <p>{summaryText}</p>
      </div>

      <div className="ai-action-list">
        <strong>Acciones sugeridas</strong>

        {topRecommendations.length === 0 && (
          <p className="empty-state">Ejecuta los agentes para generar recomendaciones accionables.</p>
        )}

        {topRecommendations.map((item) => (
          <article className={"ai-action-card " + (item.severity || "medium")} key={item._id}>
            <div>
              <span>{item.agentName || item.category}</span>
              <strong>{item.title}</strong>
              <p>{item.rationale}</p>
            </div>
          </article>
        ))}
      </div>

      <div className="agent-summary-actions">
        {canRunAgents && (
          <button className="primary-action" onClick={onRun} disabled={busy}>
            <BrainCircuit size={18} className={busy ? "spin" : ""} />
            Ejecutar agentes
          </button>
        )}

        <button className="secondary-action" onClick={onOpenAgents} type="button">
          <ArrowRight size={18} />
          Ver detalle
        </button>
      </div>
    </div>
  );
}

function CampaignDetailModal({ campaign, canAnalyze, canExecute, dateRange, open, recommendations, onAnalysisCreated, onClose }) {
  const [aiBusy, setAiBusy] = useState(false);
  const [recommendationBusy, setRecommendationBusy] = useState(false);
  const [updatingRecommendationId, setUpdatingRecommendationId] = useState(null);
  const [aiError, setAiError] = useState("");
  const [aiSuccess, setAiSuccess] = useState("");
  const [aiAnalyses, setAiAnalyses] = useState([]);

  useEffect(() => {
    if (!open || !campaign?._id) return;
    setAiError("");
    fetchCampaignAiAnalyses(campaign._id)
      .then((result) => setAiAnalyses(result.analyses || []))
      .catch(() => setAiError("No pudimos cargar los análisis IA guardados."));
  }, [open, campaign?._id]);

  async function runCampaignAnalysis() {
    const question = "Analiza esta campaña considerando el contexto de la empresa, detecta problemas principales y prioriza oportunidades de mejora.";
    if (aiBusy || !campaign?._id) return;
    setAiBusy(true);
    setAiError("");
    setAiSuccess("");
    try {
      const result = await analyzeCampaignWithAi(campaign._id, {
        message: question,
        since: dateRange?.since,
        until: dateRange?.until
      });
      setAiAnalyses((current) => [result.analysis, ...current].filter(Boolean));
      await onAnalysisCreated?.();
    } catch (error) {
      setAiError(error.response?.data?.message || "No pudimos analizar esta campaña con IA.");
    } finally {
      setAiBusy(false);
    }
  }

  async function generateCampaignRecommendation() {
    if (recommendationBusy || !campaign?._id) return;
    setRecommendationBusy(true);
    setAiError("");
    setAiSuccess("");
    try {
      const result = await generateCampaignAiRecommendation(campaign._id, { focus: "full" });
      setAiAnalyses((current) => [result.analysis, ...current].filter(Boolean));
      await onAnalysisCreated?.();
    } catch (error) {
      setAiError(error.response?.data?.message || "No pudimos generar la recomendación para esta campaña.");
    } finally {
      setRecommendationBusy(false);
    }
  }

  async function updateCampaignWithRecommendation(recommendationId) {
    if (!recommendationId || updatingRecommendationId) return;
    setUpdatingRecommendationId(recommendationId);
    setAiError("");
    setAiSuccess("");
    try {
      const recommendation = recommendations.find((item) => item._id === recommendationId);
      if (!recommendation || !["approved", "executed"].includes(recommendation.status)) {
        await reviewRecommendation(recommendationId, "approved");
      }
      const result = await executeRecommendation(recommendationId);
      setAiSuccess(result?.result?.providerMessage || "Campaña actualizada con la recomendación seleccionada.");
      await onAnalysisCreated?.();
    } catch (error) {
      setAiError(error.response?.data?.message || "No pudimos actualizar la campaña con esta recomendación.");
    } finally {
      setUpdatingRecommendationId(null);
    }
  }

  if (!open || !campaign) return null;
  const hasCampaignAnalysis = aiAnalyses.some((analysis) => !analysis.recommendationId);
  const recommendationById = new Map((recommendations || []).map((item) => [item._id, item]));
  const entities = campaign.entities || [];
  const isGoogle = campaign.platform?.includes("Google");
  const adsets = entities.filter((entity) => entity.type === "audience").length;
  const ads = entities.filter((entity) => entity.type === "ad").length;
  const placements = entities.filter((entity) => entity.type === "placement").length;
  const googleGeoCount = (campaign.geoPerformance || campaign.rawGoogle?.geoPerformance || []).length;
  const googleSearchTermCount = (campaign.searchTerms || campaign.rawGoogle?.searchTerms || []).length;
  const googleKeywordCount = (campaign.keywords || campaign.rawGoogle?.keywords || []).length;

  return (
    <div className="campaign-modal-backdrop" role="dialog" aria-modal="true">
      <section className="campaign-modal">
        <header className="campaign-modal-header">
          <div>
            <p className="eyebrow">{campaign.sourceAccountName || campaign.platform}</p>
            <h2>{campaign.name}</h2>
            <div className="campaign-detail-tags">
              <span>{campaign.platform}</span>
              <span>{campaign.status}</span>
              <span>{campaign.objective || "Sin objetivo"}</span>
              {(campaign.apps || []).map((app) => <span key={app.id}>{app.name || app.id}</span>)}
            </div>
          </div>
          <button className="icon-button" onClick={onClose} title="Cerrar detalle" type="button">
            <X size={18} />
          </button>
        </header>

        <div className="campaign-modal-body">
          <div className="campaign-kpi-grid">
            <Metric icon={CircleDollarSign} label="Inversión" value={formatMoney(campaign.metrics?.spend || 0)} />
            <Metric icon={Target} label="Leads" value={campaign.metrics?.leads || 0} />
            <Metric icon={Activity} label="CTR" value={formatPercent(campaign.metrics?.ctr)} />
            <Metric icon={LineChart} label="CPL" value={formatMoney(campaign.metrics?.cpl || 0)} />
            <Metric icon={Activity} label="Clicks" value={campaign.metrics?.clicks || 0} />
            <Metric icon={LineChart} label="CPC" value={formatMoney(campaign.metrics?.cpc || 0)} />
            <Metric icon={LineChart} label="CPM" value={formatMoney(campaign.metrics?.cpm || 0)} />
            <Metric icon={Activity} label="Frecuencia" value={compactValue(campaign.metrics?.frequency)} />
          </div>

          <div className="panel campaign-metadata-panel">
            <div className="panel-header">
              <div>
                <p className="eyebrow">Metadata</p>
                <h2>Datos completos de campaña</h2>
              </div>
            </div>
            <CampaignMetadataGrid campaign={campaign} />
          </div>

          <div className="panel campaign-chart-panel">
            <div className="panel-header">
              <div>
                <p className="eyebrow">Histórico</p>
                <h2>Detalle diario</h2>
              </div>
            </div>
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={campaign.history || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#d8dee8" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="spend" stroke="#2563eb" fill="transparent" strokeWidth={2} />
                <Area type="monotone" dataKey="leads" stroke="#0891b2" fill="transparent" strokeWidth={2} />
                <Area type="monotone" dataKey="cpl" stroke="#dc2626" fill="transparent" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
            <DailyBreakdown history={campaign.history || []} />
          </div>

          <div className="panel campaign-ai-analysis-panel">
            <div className="panel-header">
              <div>
                <p className="eyebrow">IA por campaña</p>
                <h2>Análisis contextual y recomendación guardable</h2>
              </div>
              <BrainCircuit size={20} />
            </div>
            {canAnalyze ? (
              <div className="campaign-ai-actions campaign-ai-step-actions">
                <button className="primary-action" type="button" onClick={runCampaignAnalysis} disabled={aiBusy || recommendationBusy}>
                  {aiBusy ? <Activity className="spin" size={16} /> : <BrainCircuit size={16} />}
                  Analizar campaña
                </button>
                <button className="secondary-action" type="button" onClick={generateCampaignRecommendation} disabled={!hasCampaignAnalysis || recommendationBusy || aiBusy}>
                  {recommendationBusy ? <Activity className="spin" size={16} /> : <Play size={16} />}
                  Generar recomendación
                </button>
                <span>{hasCampaignAnalysis ? "Análisis listo. Ya puedes generar una recomendación guardable." : "Primero ejecuta el análisis para habilitar la recomendación."}</span>
              </div>
            ) : (
              <p className="empty-state">Tu perfil permite ver la información y análisis guardados, pero no solicitar nuevos análisis ni generar recomendaciones.</p>
            )}
            {aiError && <p className="account-message">{aiError}</p>}
            {aiSuccess && <p className="account-message success">{aiSuccess}</p>}
            <div className="campaign-ai-history">
              {aiAnalyses.length === 0 && <p className="empty-state">Aún no hay análisis IA guardados para esta campaña.</p>}
              {aiAnalyses.slice(0, 4).map((analysis) => (
                <article className={"campaign-recommendation " + (analysis.question?.toLowerCase().includes("recomendación") ? "high" : "medium")} key={analysis._id}>
                  <span>{new Date(analysis.createdAt).toLocaleString("es-CL")} · {analysis.recommendationId ? "recomendación #" + analysis.recommendationId.slice(0, 8) : "análisis guardado"}</span>
                  <strong>{analysis.question}</strong>
                  <RichAiResponse text={analysis.answer} />
                  {analysis.recommendationId && (() => {
                    const recommendation = recommendationById.get(analysis.recommendationId);
                    const isExecuted = recommendation?.status === "executed";
                    const isUpdating = updatingRecommendationId === analysis.recommendationId;
                    return (
                      <div className="campaign-recommendation-actions">
                        {canExecute && (
                          <button
                            className="primary-action"
                            type="button"
                            onClick={() => updateCampaignWithRecommendation(analysis.recommendationId)}
                            disabled={isExecuted || isUpdating || recommendationBusy || aiBusy}
                          >
                            {isUpdating ? <Activity className="spin" size={16} /> : <Play size={16} />}
                            {isExecuted ? "Campaña actualizada" : "Actualizar campaña"}
                          </button>
                        )}
                        <span>{recommendation?.status ? "Estado: " + recommendation.status : "Lista para aprobar y ejecutar"}</span>
                      </div>
                    );
                  })()}
                </article>
              ))}
            </div>
          </div>

          <div className="campaign-modal-grid">
            <div className="panel campaign-structure-panel">
              <div className="panel-header">
                <div>
                  <p className="eyebrow">{isGoogle ? "Estructura Google Ads" : "Estructura Meta"}</p>
                  <h2>{isGoogle ? "Geografía, búsquedas y keywords" : "Entidades y señales"}</h2>
                </div>
              </div>
              <div className="campaign-structure-counts">
                {isGoogle ? (
                  <>
                    <StatPill label="Geografía" value={googleGeoCount} />
                    <StatPill label="Búsquedas" value={googleSearchTermCount} />
                    <StatPill label="Keywords" value={googleKeywordCount} />
                    <StatPill label="Grupos" value={adsets} />
                  </>
                ) : (
                  <>
                    <StatPill label="Ad sets" value={adsets} />
                    <StatPill label="Ads" value={ads} />
                    <StatPill label="Ubicaciones" value={placements} />
                    <StatPill label="Formularios" value={campaign.leadForms?.length || 0} />
                  </>
                )}
              </div>
              {isGoogle ? <CampaignGoogleDetails campaign={campaign} /> : <CampaignMetaDetails campaign={campaign} />}
              <details className="raw-meta-details campaign-raw-details">
                <summary>{isGoogle ? "Ver objeto Google normalizado" : "Ver objeto Meta normalizado"}</summary>
                <pre>{JSON.stringify(isGoogle ? (campaign.rawGoogle || {}) : (campaign.rawMeta || {}), null, 2)}</pre>
              </details>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function CampaignDetailWorkspace({ campaigns, recommendations, selectedCampaign, selectedCampaignId, onSelectCampaign }) {
  const campaignRecommendations = recommendations.filter((item) => item.campaign?._id === selectedCampaign?._id || item.campaign === selectedCampaign?._id);
  const entities = selectedCampaign?.entities || [];
  const adsets = entities.filter((entity) => entity.type === "audience").length;
  const ads = entities.filter((entity) => entity.type === "ad").length;
  const placements = entities.filter((entity) => entity.type === "placement").length;

  return (
    <section className="campaign-detail-workspace">
      <div className="panel campaign-index-panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Listado</p>
            <h2>Campañas del filtro actual</h2>
          </div>
          <span className="count">{campaigns.length}</span>
        </div>
        <div className="campaign-detail-list">
          {campaigns.length === 0 && <p className="empty-state">No hay campañas para las cuentas, apps y fechas seleccionadas.</p>}
          {campaigns.map((campaign) => (
            <button className={"campaign-detail-row " + (campaign._id === selectedCampaignId ? "selected" : "")} key={campaign._id} onClick={() => onSelectCampaign(campaign._id)} type="button">
              <span className={"platform-dot " + (campaign.platform.includes("Google") ? "google" : "meta")} />
              <span>
                <strong>{campaign.name}</strong>
                <small>{campaign.sourceAccountName || campaign.platform} · {campaign.status} · {campaign.objective || "sin objetivo"}</small>
              </span>
              <em>{formatMoney(campaign.metrics?.spend || 0)}</em>
            </button>
          ))}
        </div>
      </div>

      <div className="campaign-detail-main">
        {!selectedCampaign ? (
          <div className="panel campaign-empty-detail">
            <p className="empty-state">Selecciona una campaña para ver su detalle.</p>
          </div>
        ) : (
          <>
            <div className="panel campaign-detail-hero">
              <div>
                <p className="eyebrow">{selectedCampaign.sourceAccountName || selectedCampaign.platform}</p>
                <h2>{selectedCampaign.name}</h2>
                <div className="campaign-detail-tags">
                  <span>{selectedCampaign.platform}</span>
                  <span>{selectedCampaign.status}</span>
                  <span>{selectedCampaign.objective || "Sin objetivo"}</span>
                  {(selectedCampaign.apps || []).map((app) => <span key={app.id}>{app.name || app.id}</span>)}
                </div>
              </div>
              <div className="campaign-detail-status">
                <strong>{formatMoney(selectedCampaign.metrics?.cpl || 0)}</strong>
                <span>CPL actual</span>
              </div>
            </div>

            <div className="campaign-kpi-grid">
              <Metric icon={CircleDollarSign} label="Inversión" value={formatMoney(selectedCampaign.metrics?.spend || 0)} />
              <Metric icon={Target} label="Leads" value={selectedCampaign.metrics?.leads || 0} />
              <Metric icon={Activity} label="CTR" value={formatPercent(selectedCampaign.metrics?.ctr)} />
              <Metric icon={LineChart} label="Frecuencia" value={compactValue(selectedCampaign.metrics?.frequency)} />
            </div>

            <div className="panel campaign-chart-panel">
              <div className="panel-header">
                <div>
                  <p className="eyebrow">Histórico</p>
                  <h2>Detalle diario de performance</h2>
                </div>
              </div>
              <ResponsiveContainer width="100%" height={260}>
                <AreaChart data={selectedCampaign.history || []}>
                  <defs>
                    <linearGradient id="campaignDetailSpend" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="5%" stopColor="#2563eb" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#d8dee8" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="spend" stroke="#2563eb" fill="url(#campaignDetailSpend)" strokeWidth={2} />
                  <Area type="monotone" dataKey="leads" stroke="#0891b2" fill="transparent" strokeWidth={2} />
                  <Area type="monotone" dataKey="cpl" stroke="#dc2626" fill="transparent" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
              <DailyBreakdown history={selectedCampaign.history || []} />
            </div>

            <div className="campaign-detail-sections">
              <div className="panel campaign-structure-panel">
                <div className="panel-header">
                  <div>
                    <p className="eyebrow">Estructura Meta</p>
                    <h2>Ad sets, anuncios y ubicaciones</h2>
                  </div>
                </div>
                <div className="campaign-structure-counts">
                  <StatPill label="Ad sets" value={adsets} />
                  <StatPill label="Ads" value={ads} />
                  <StatPill label="Ubicaciones" value={placements} />
                  <StatPill label="Formularios" value={selectedCampaign.leadForms?.length || 0} />
                </div>
                <CampaignMetaDetails campaign={selectedCampaign} />
              </div>

              <div className="panel campaign-recommendations-panel">
                <div className="panel-header">
                  <div>
                    <p className="eyebrow">IA</p>
                    <h2>Recomendaciones asociadas</h2>
                  </div>
                  <span className="count">{campaignRecommendations.length}</span>
                </div>
                <div className="campaign-recommendation-list">
                  {campaignRecommendations.length === 0 && <p className="empty-state">No hay recomendaciones asociadas a esta campaña.</p>}
                  {campaignRecommendations.map((recommendation) => (
                    <article className={"campaign-recommendation " + recommendation.severity} key={recommendation._id}>
                      <span>{recommendation.status} · {recommendation.agentName || recommendation.category}</span>
                      <strong>{recommendation.title}</strong>
                      <p>{recommendation.rationale}</p>
                    </article>
                  ))}
                </div>
                <details className="raw-meta-details">
                  <summary>Ver objeto Meta normalizado</summary>
                  <pre>{JSON.stringify(selectedCampaign.rawMeta || {}, null, 2)}</pre>
                </details>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function getRecommendationUiStatus(status) {
  if (status === "pending") return "new";
  if (status === "approved") return "in_progress";
  if (status === "executed" || status === "rejected") return "closed";
  return "new";
}

function getRecommendationUiStatusLabel(status) {
  const uiStatus = getRecommendationUiStatus(status);

  if (uiStatus === "new") return "Nueva";
  if (uiStatus === "in_progress") return "En gestión";
  if (uiStatus === "closed") return "Cerrada";

  return "Nueva";
}

function RecommendationReport({ recommendations = [], onOpenRecommendation }) {
  const [statusFilter, setStatusFilter] = useState("all");

  const normalizedRecommendations = [...recommendations]
    .filter((item) => item.status !== "rejected")
    .map((item) => ({
      ...item,
      uiStatus: getRecommendationUiStatus(item.status),
      uiStatusLabel: getRecommendationUiStatusLabel(item.status)
    }))
    .sort((a, b) => {
      const uiStatusOrder = { new: 0, in_progress: 1, closed: 2 };
      const severityOrder = { high: 0, medium: 1, low: 2 };

      return (
        (uiStatusOrder[a.uiStatus] ?? 9) - (uiStatusOrder[b.uiStatus] ?? 9) ||
        (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9)
      );
    });

  const filteredRecommendations =
    statusFilter === "all"
      ? normalizedRecommendations
      : normalizedRecommendations.filter((item) => item.uiStatus === statusFilter);

  const byUiStatus = countBy(normalizedRecommendations, (item) => item.uiStatus);
  const bySeverity = countBy(normalizedRecommendations, (item) => item.severity);

  const byCategory = Object.entries(
    countBy(normalizedRecommendations, (item) => item.category || item.agentName || "Sin categoría")
  ).slice(0, 5);

  return (
    <div className="panel recommendation-report-panel">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Reporte</p>
          <h2>Resumen de recomendaciones</h2>
        </div>
        <span className="count">{normalizedRecommendations.length}</span>
      </div>

      <div className="recommendation-report-grid">
        <div className="report-box">
          <strong>Por estado</strong>
          <StatPill label="Nuevas" value={byUiStatus.new || 0} />
          <StatPill label="En gestión" value={byUiStatus.in_progress || 0} />
          <StatPill label="Cerradas" value={byUiStatus.closed || 0} />
        </div>

        <div className="report-box">
          <strong>Por severidad</strong>
          <StatPill label="Alta" value={bySeverity.high || 0} />
          <StatPill label="Media" value={bySeverity.medium || 0} />
          <StatPill label="Baja" value={bySeverity.low || 0} />
        </div>

        <div className="report-box">
          <strong>Categorías principales</strong>

          <div className="report-category-list">
            {byCategory.length === 0 && (
              <p className="empty-state">Sin categorías detectadas.</p>
            )}

            {byCategory.map(([category, total]) => (
              <div className="report-category-row" key={category}>
                <span>{category}</span>
                <strong>{total}</strong>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="recommendation-toolbar">
        <div>
          <strong>Listado de recomendaciones</strong>
          <span>
            Mostrando {filteredRecommendations.length} de {normalizedRecommendations.length}
          </span>
        </div>

        <label>
          <span>Estado</span>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option value="all">Todas</option>
            <option value="new">Nuevas</option>
            <option value="in_progress">En gestión</option>
            <option value="closed">Cerradas</option>
          </select>
        </label>
      </div>

      <div className="recommendation-list recommendation-list-scroll">
        {filteredRecommendations.length === 0 && (
          <p className="empty-state">No hay recomendaciones para este filtro.</p>
        )}

        {filteredRecommendations.map((recommendation) => (
          <button
            className={"recommendation-card " + (recommendation.severity || "medium")}
            key={recommendation._id}
            type="button"
            onClick={() => onOpenRecommendation?.(recommendation._id)}
          >
            <div className="recommendation-card-header">
              <span className={"severity-dot " + (recommendation.severity || "medium")} />

              <small>
                {recommendation.agentName || recommendation.category}
              </small>

              <span className={"recommendation-status-badge " + recommendation.uiStatus}>
                {recommendation.uiStatusLabel}
              </span>
            </div>

            <strong>{recommendation.title}</strong>
            <p>{recommendation.rationale}</p>
          </button>
        ))}
      </div>
    </div>
  );
}


function RecommendationDetailWorkspace({
  recommendation,
  campaigns = [],
  busy,
  can,
  onBack,
  onExecute,
  onReview,
  onUpdate
}) {
  const campaign = campaigns.find((item) => {
    const recommendationCampaignId =
      recommendation?.campaign?._id || recommendation?.campaign;

    return item._id === recommendationCampaignId;
  });

  if (!recommendation) {
    return (
      <section className="recommendation-detail-workspace">
        <div className="panel">
          <p className="empty-state">No se encontró la recomendación seleccionada.</p>
          <button className="secondary-action" onClick={onBack} type="button">
            <ArrowRight size={16} />
            Volver al dashboard
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="recommendation-detail-workspace">
      <div className="recommendation-detail-header panel">
        <div>
          <p className="eyebrow">Recomendación IA</p>
          <h2>{recommendation.title}</h2>

          <div className="recommendation-detail-tags">
            <span className={"approval-status " + recommendation.status}>
              {recommendation.status}
            </span>
            <span className={"severity-badge " + recommendation.severity}>
              {recommendation.severity}
            </span>
            <span>{recommendation.agentName || recommendation.category}</span>
          </div>
        </div>

        <button className="secondary-action" onClick={onBack} type="button">
          Volver
        </button>
      </div>

      <div className="recommendation-detail-grid">
        <div className="panel recommendation-main-detail">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Análisis</p>
              <h2>Detalle de la recomendación</h2>
            </div>
          </div>

          <div className="recommendation-detail-section">
            <strong>Razonamiento</strong>
            <p>{recommendation.rationale || "Sin explicación disponible."}</p>
          </div>

          <div className="recommendation-detail-section">
            <strong>Impacto esperado</strong>
            <p>{recommendation.expectedImpact || "Sin impacto estimado."}</p>
          </div>

          <div className="recommendation-detail-section">
            <strong>Acción sugerida</strong>
            <div className="action-summary-card">
              <span>Tipo</span>
              <strong>{recommendation.action?.type || "Sin acción"}</strong>

              <span>Target</span>
              <strong>{recommendation.action?.target || "Sin target"}</strong>
            </div>
          </div>

          <details className="raw-meta-details" open>
            <summary>Payload técnico</summary>
            <pre>{JSON.stringify(recommendation.action?.payload || {}, null, 2)}</pre>
          </details>
        </div>

        <aside className="panel recommendation-side-detail">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Campaña</p>
              <h2>Contexto asociado</h2>
            </div>
          </div>

          {!campaign ? (
            <p className="empty-state">No hay campaña asociada a esta recomendación.</p>
          ) : (
            <>
              <div className="campaign-context-card">
                <strong>{campaign.name}</strong>
                <span>{campaign.platform}</span>
                <span>{campaign.sourceAccountName || "Sin cuenta"}</span>
              </div>

              <div className="campaign-context-grid">
                <StatPill label="Inversión" value={formatMoney(campaign.metrics?.spend || 0)} />
                <StatPill label="Leads" value={campaign.metrics?.leads || 0} />
                <StatPill label="CPL" value={formatMoney(campaign.metrics?.cpl || 0)} />
                <StatPill label="CTR" value={formatPercent(campaign.metrics?.ctr)} />
              </div>
            </>
          )}

          <div className="recommendation-detail-actions">
            {can("recommendations:review") && recommendation.status !== "approved" && recommendation.status !== "executed" && (
              <button
                className="primary-action"
                disabled={busy}
                onClick={() => onReview(recommendation._id, "approved")}
                type="button"
              >
                <Check size={16} />
                Aprobar
              </button>
            )}

            {can("recommendations:review") && recommendation.status !== "rejected" && recommendation.status !== "executed" && (
              <button
                className="secondary-action danger-action"
                disabled={busy}
                onClick={() => onReview(recommendation._id, "rejected")}
                type="button"
              >
                <X size={16} />
                Rechazar
              </button>
            )}

            {can("actions:execute") && recommendation.status === "approved" && (
              <button
                className="primary-action publish-action"
                disabled={busy}
                onClick={() => onExecute(recommendation._id)}
                type="button"
              >
                <Play size={16} />
                Publicar cambio
              </button>
            )}
          </div>

          <div className="ai-placeholder-box">
            <BrainCircuit size={20} />
            <strong>Asistente IA</strong>
            <p>
              En el siguiente paso agregamos aquí un asistente para preguntarle al LLM cómo mejorar esta recomendación,
              pedir alternativas o generar una explicación para negocio.
            </p>
          </div>
        </aside>
      </div>
    </section>
  );
}
function formatPercent(value) {
  return ((value || 0) * 100).toFixed(2) + "%";
}

function compactValue(value) {
  if (value === undefined || value === null || value === "") return "Sin dato";
  if (typeof value === "number") return Number.isInteger(value) ? value : value.toFixed(2);
  return String(value);
}

function CampaignMetadataGrid({ campaign }) {
  const isGoogle = campaign.platform?.includes("Google");
  const rawMeta = campaign.rawMeta?.campaign || {};
  const rawGoogle = campaign.rawGoogle?.campaign || campaign.rawGoogle || {};
  const raw = isGoogle ? rawGoogle : rawMeta;

  const items = isGoogle ? [
    ["ID interno", campaign._id],
    ["ID Google", campaign.externalId || raw.id],
    ["Customer ID", campaign.sourceAccountId || campaign.adAccountId],
    ["Cuenta", campaign.sourceAccountName],
    ["Estado Google", campaign.configuredStatus || raw.status || campaign.status],
    ["Tipo de canal", raw.advertisingChannelType || raw.advertising_channel_type || campaign.objective],
    ["Modelo", campaign.model],
    ["Bidding strategy", campaign.bidStrategy || raw.biddingStrategyType || raw.bidding_strategy_type],
    ["Presupuesto", formatMoney(campaign.budget || raw.budget || 0)],
    ["Budget remaining", campaign.budgetRemaining !== undefined ? formatMoney(campaign.budgetRemaining || 0) : null],
    ["Inicio", raw.start_time || raw.startTime],
    ["Fin", raw.stop_time || raw.stopTime],
    ["Última actualización", raw.updated_time || raw.updatedTime]
  ] : [
    ["ID interno", campaign._id],
    ["ID Meta", campaign.externalId || raw.id],
    ["Ad account", campaign.adAccountId],
    ["Cuenta", campaign.sourceAccountName],
    ["Estado Meta", campaign.configuredStatus || raw.configured_status || raw.status],
    ["Objetivo", campaign.objective || raw.objective],
    ["Modelo", campaign.model],
    ["Buying type", raw.buying_type],
    ["Budget remaining", formatMoney(campaign.budgetRemaining || 0)],
    ["Bid strategy", campaign.bidStrategy || raw.bid_strategy],
    ["Inicio", raw.start_time],
    ["Fin", raw.stop_time],
    ["Creada", raw.created_time],
    ["Actualizada", raw.updated_time]
  ];

  return (
    <div className="campaign-metadata-grid">
      {items.filter(([, value]) => value !== undefined && value !== null && value !== "").map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{String(value)}</strong>
        </div>
      ))}
    </div>
  );
}

function EntityRawDetails({ entity }) {
  const detail = {
    externalId: entity.externalId,
    adsetId: entity.adsetId,
    adId: entity.adId,
    searchTerm: entity.searchTerm,
    keyword: entity.keyword,
    matchType: entity.matchType,
    location: entity.location || entity.geoTarget || entity.region || entity.city,
    targeting: entity.targeting,
    promotedObject: entity.promotedObject,
    creative: entity.creative,
    learningSignals: entity.learningSignals,
    qualitySignals: entity.qualitySignals,
    optimizationGoal: entity.optimizationGoal,
    billingEvent: entity.billingEvent,
    publisherPlatform: entity.publisherPlatform,
    platformPosition: entity.platformPosition
  };

  return (
    <details className="entity-raw-details">
      <summary>Datos</summary>
      <pre>{JSON.stringify(detail, null, 2)}</pre>
    </details>
  );
}

function EntityTable({ title, entities, empty }) {
  const pageSize = 10;
  const [page, setPage] = useState(0);
  const sortedEntities = useMemo(() => [...entities].sort((a, b) => Number(b.spend || 0) - Number(a.spend || 0)), [entities]);
  const totalPages = Math.max(1, Math.ceil(sortedEntities.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const visibleEntities = sortedEntities.slice(safePage * pageSize, safePage * pageSize + pageSize);

  useEffect(() => {
    setPage(0);
  }, [entities.length]);

  return (
    <div className="entity-table-block">
      <div className="entity-table-title">
        <strong>{title}</strong>
        <span>{entities.length}</span>
      </div>
      <GoogleTableSummary rows={entities} label={title} />
      <div className="entity-table">
        <div className="entity-row entity-head">
          <span>Nombre</span>
          <span>Estado</span>
          <span>Inversión</span>
          <span>Leads</span>
          <span>CPL</span>
          <span>CTR</span>
          <span>Detalle</span>
        </div>
        {entities.length === 0 && <p className="empty-state">{empty}</p>}
        {visibleEntities.map((entity, index) => (
          <div className="entity-row" key={(entity.externalId || entity.name || entity.type) + index}>
            <span>{entity.name || "Sin nombre"}</span>
            <span>{entity.status || entity.configuredStatus || "Sin dato"}</span>
            <span>{formatMoney(entity.spend || 0)}</span>
            <span>{entity.leads || 0}</span>
            <span>{formatMoney(entity.cpl || 0)}</span>
            <span>{formatPercent(entity.ctr)}</span>
            <span><EntityRawDetails entity={entity} /></span>
          </div>
        ))}
      </div>
      <TablePagination page={safePage} pageSize={pageSize} total={sortedEntities.length} onPageChange={setPage} />
    </div>
  );
}

function translateLocationType(value) {
  if (value === "LOCATION_OF_PRESENCE") return "Presencia";
  if (value === "AREA_OF_INTEREST") return "Interés";
  return value || "—";
}

function displayGeoValue(value) {
  if (!value || value === "—") return "No disponible";
  return value;
}

function normalizeGoogleEntity(row = {}, type = "google") {
  const metrics = row.metrics || row;
  const spend = row.spend ?? metrics.spend ?? metrics.cost ?? (metrics.cost_micros ? metrics.cost_micros / 1000000 : 0);
  const leads = row.leads ?? row.conversions ?? metrics.leads ?? metrics.conversions ?? 0;
  const clicks = row.clicks ?? metrics.clicks ?? 0;
  const impressions = row.impressions ?? metrics.impressions ?? 0;
  const ctr = row.ctr ?? metrics.ctr ?? (impressions ? clicks / impressions : 0);
  const cpl = row.cpl ?? row.cpa ?? (leads ? spend / leads : 0);

  return {
    ...row,
    type,
    name: row.name || row.searchTerm || row.search_term || row.keyword || row.keywordText || row.location || row.region || row.city || row.country || "Sin nombre",
    status: row.status || row.matchType || row.match_type || row.device || "Sin dato",
    spend,
    leads,
    cpl,
    ctr,
    clicks,
    impressions
  };
}

function getGoogleRowsSummary(rows = []) {
  const totals = rows.reduce(
    (acc, row) => {
      const spend = Number(row.spend || 0);
      const clicks = Number(row.clicks || 0);
      const impressions = Number(row.impressions || 0);
      const leads = Number(row.leads ?? row.conversions ?? 0);

      acc.spend += spend;
      acc.clicks += clicks;
      acc.impressions += impressions;
      acc.leads += leads;
      return acc;
    },
    { spend: 0, clicks: 0, impressions: 0, leads: 0 }
  );

  return {
    ...totals,
    ctr: totals.impressions ? totals.clicks / totals.impressions : 0,
    cpa: totals.leads ? totals.spend / totals.leads : 0
  };
}

function GoogleTableSummary({ rows = [], label = "registros" }) {
  const summary = getGoogleRowsSummary(rows);

  return (
    <div className="google-table-summary">
      <StatPill label={label} value={rows.length} />
      <StatPill label="Inversión" value={formatMoney(summary.spend)} />
      <StatPill label="Clicks" value={summary.clicks} />
      <StatPill label="Conversiones" value={compactValue(summary.leads)} />
      <StatPill label="CTR prom." value={formatPercent(summary.ctr)} />
      <StatPill label="CPA prom." value={formatMoney(summary.cpa)} />
    </div>
  );
}

function TablePagination({ page, pageSize, total, onPageChange }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const firstRow = total === 0 ? 0 : page * pageSize + 1;
  const lastRow = Math.min(total, (page + 1) * pageSize);

  if (total <= pageSize) {
    return (
      <div className="table-pagination compact">
        <span>{total} registros</span>
      </div>
    );
  }

  return (
    <div className="table-pagination">
      <span>
        {firstRow}-{lastRow} de {total}
      </span>
      <div>
        <button type="button" onClick={() => onPageChange(Math.max(0, page - 1))} disabled={page === 0}>
          Anterior
        </button>
        <strong>{page + 1}/{totalPages}</strong>
        <button type="button" onClick={() => onPageChange(Math.min(totalPages - 1, page + 1))} disabled={page >= totalPages - 1}>
          Siguiente
        </button>
      </div>
    </div>
  );
}

function GoogleGeoTable({ rows = [] }) {
  const pageSize = 10;
  const [page, setPage] = useState(0);
  const sortedRows = useMemo(() => [...rows].sort((a, b) => Number(b.spend || 0) - Number(a.spend || 0)), [rows]);
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const visibleRows = sortedRows.slice(safePage * pageSize, safePage * pageSize + pageSize);

  useEffect(() => {
    setPage(0);
  }, [rows.length]);

  return (
    <div className="entity-table-block">
      <div className="entity-table-title">
        <strong>Performance geográfica</strong>
        <span>{rows.length}</span>
      </div>

      <GoogleTableSummary rows={rows} label="Zonas" />

      <div style={{ overflowX: "auto" }}>
        <div className="entity-table google-geo-table" style={{ minWidth: 1120 }}>
          <div
            className="entity-row entity-head"
            style={{ display: "grid", gridTemplateColumns: "1.5fr 1fr 1.2fr .85fr .75fr .75fr .75fr .85fr", gap: 12 }}
          >
            <span>Ubicación</span>
            <span>Tipo</span>
            <span>Zona</span>
            <span>Inversión</span>
            <span>Clicks</span>
            <span>Conv.</span>
            <span>CTR</span>
            <span>CPA</span>
          </div>

          {rows.length === 0 && <p className="empty-state">Aún no hay datos geográficos sincronizados para esta campaña.</p>}

          {visibleRows.map((row, index) => (
            <div
              className="entity-row"
              key={(row.externalId || row.name || "geo") + index}
              style={{ display: "grid", gridTemplateColumns: "1.5fr 1fr 1.2fr .85fr .75fr .75fr .75fr .85fr", gap: 12 }}
            >
              <span>{row.name || "Sin ubicación"}</span>
              <span>{translateLocationType(row.locationType || row.status)}</span>
              <span>{[displayGeoValue(row.countryName || row.countryCode), displayGeoValue(row.regionName), displayGeoValue(row.cityName)].filter((item) => item !== "No disponible").join(" · ") || "No disponible"}</span>
              <span>{formatMoney(row.spend || 0)}</span>
              <span>{row.clicks || 0}</span>
              <span>{compactValue(row.leads || row.conversions || 0)}</span>
              <span>{formatPercent(row.ctr)}</span>
              <span>{formatMoney(row.cpa || row.cpl || 0)}</span>
            </div>
          ))}
        </div>
      </div>

      <TablePagination page={safePage} pageSize={pageSize} total={sortedRows.length} onPageChange={setPage} />
    </div>
  );
}

function GooglePerformanceTable({ title, rows = [], empty }) {
  const pageSize = 10;
  const [page, setPage] = useState(0);
  const sortedRows = useMemo(() => [...rows].sort((a, b) => Number(b.spend || 0) - Number(a.spend || 0)), [rows]);
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const visibleRows = sortedRows.slice(safePage * pageSize, safePage * pageSize + pageSize);

  useEffect(() => {
    setPage(0);
  }, [rows.length]);

  return (
    <div className="entity-table-block">
      <div className="entity-table-title">
        <strong>{title}</strong>
        <span>{rows.length}</span>
      </div>

      <GoogleTableSummary rows={rows} label={title} />

      <div style={{ overflowX: "auto" }}>
        <div className="entity-table google-performance-table" style={{ minWidth: 1140 }}>
          <div
            className="entity-row entity-head"
            style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1.4fr 1fr .75fr .75fr .75fr .9fr", gap: 12 }}
          >
            <span>Nombre</span>
            <span>Estado</span>
            <span>Grupo</span>
            <span>Inversión</span>
            <span>Clicks</span>
            <span>Leads</span>
            <span>CTR</span>
            <span>CPA</span>
          </div>

          {rows.length === 0 && <p className="empty-state">{empty}</p>}

          {visibleRows.map((row, index) => (
            <div
              className="entity-row"
              key={(row.externalId || row.name || title) + index}
              style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1.4fr 1fr .75fr .75fr .75fr .9fr", gap: 12 }}
            >
              <span>{row.name || "Sin nombre"}</span>
              <span>{row.status || row.configuredStatus || "Sin estado"}</span>
              <span>{row.adGroupName || "—"}</span>
              <span>{formatMoney(row.spend || 0)}</span>
              <span>{row.clicks || 0}</span>
              <span>{row.leads || row.conversions || 0}</span>
              <span>{formatPercent(row.ctr)}</span>
              <span>{formatMoney(row.cpa || row.cpl || 0)}</span>
            </div>
          ))}
        </div>
      </div>

      <TablePagination page={safePage} pageSize={pageSize} total={sortedRows.length} onPageChange={setPage} />
    </div>
  );
}

function CampaignGoogleDetails({ campaign }) {
  const rawGoogle = campaign.rawGoogle || {};
  const geoRows = (campaign.geoPerformance || rawGoogle.geoPerformance || rawGoogle.geoRows || []).map((row) => normalizeGoogleEntity(row, "geo"));
  const searchTerms = (campaign.searchTerms || rawGoogle.searchTerms || rawGoogle.searchTermRows || []).map((row) => normalizeGoogleEntity(row, "search_term"));
  const keywords = (campaign.keywords || rawGoogle.keywords || rawGoogle.keywordRows || []).map((row) => normalizeGoogleEntity(row, "keyword"));

  return (
    <div className="campaign-meta-details">
      <div className="detail-grid">
        <div className="detail-card">
          <span>Tipo de campaña</span>
          <strong>{campaign.objective || campaign.model || "Google Ads"}</strong>
          <small>{campaign.status || "Sin estado"}</small>
        </div>
        <div className="detail-card">
          <span>Inversión</span>
          <strong>{formatMoney(campaign.metrics?.spend || 0)}</strong>
          <small>CPC {formatMoney(campaign.metrics?.cpc || 0)} · CPM {formatMoney(campaign.metrics?.cpm || 0)}</small>
        </div>
        <div className="detail-card">
          <span>Conversiones</span>
          <strong>{campaign.metrics?.leads || campaign.metrics?.conversions || 0}</strong>
          <small>CPL/CPA {formatMoney(campaign.metrics?.cpl || campaign.metrics?.cpa || 0)}</small>
        </div>
        <div className="detail-card">
          <span>CTR</span>
          <strong>{formatPercent(campaign.metrics?.ctr)}</strong>
          <small>{campaign.metrics?.clicks || 0} clicks</small>
        </div>
      </div>

      <div className="signals-panel">
        <div>
          <strong>Señales Google Ads</strong>
          <span>Geografía, términos de búsqueda y keywords sincronizados desde Google Ads.</span>
        </div>
        <div className="signal-list">
          <span>Geografía: {geoRows.length}</span>
          <span>Búsquedas: {searchTerms.length}</span>
          <span>Keywords: {keywords.length}</span>
        </div>
      </div>

      <GoogleGeoTable rows={geoRows} />
      <GooglePerformanceTable title="Términos de búsqueda" rows={searchTerms} empty="Aún no hay términos de búsqueda sincronizados para esta campaña." />
      <GooglePerformanceTable title="Keywords" rows={keywords} empty="Aún no hay keywords sincronizadas para esta campaña." />
    </div>
  );
}

function CampaignMetaDetails({ campaign }) {
  const entities = campaign.entities || [];
  const audiences = entities.filter((entity) => entity.type === "audience");
  const ads = entities.filter((entity) => entity.type === "ad");
  const placements = entities.filter((entity) => entity.type === "placement");
  const signals = campaign.platformSignals || {};
  const adsetLearning = signals.adsetsLearning || [];
  const adsQuality = ads.filter((entity) => entity.qualitySignals && Object.values(entity.qualitySignals).some(Boolean));

  return (
    <div className="campaign-meta-details">
      <div className="detail-grid">
        <div className="detail-card">
          <span>Tipo de campaña</span>
          <strong>{campaign.objective || campaign.model || "Meta Ads"}</strong>
          <small>{campaign.status || "Sin estado"} · {campaign.configuredStatus || "sin estado Meta"}</small>
        </div>
        <div className="detail-card">
          <span>Inversión</span>
          <strong>{formatMoney(campaign.metrics?.spend || 0)}</strong>
          <small>CPC {formatMoney(campaign.metrics?.cpc || 0)} · CPM {formatMoney(campaign.metrics?.cpm || 0)}</small>
        </div>
        <div className="detail-card">
          <span>Leads</span>
          <strong>{campaign.metrics?.leads || 0}</strong>
          <small>CPL {formatMoney(campaign.metrics?.cpl || 0)} · CVR {formatPercent(campaign.metrics?.conversionRate)}</small>
        </div>
        <div className="detail-card">
          <span>CTR</span>
          <strong>{formatPercent(campaign.metrics?.ctr)}</strong>
          <small>{campaign.metrics?.clicks || 0} clicks · {compactValue(campaign.metrics?.impressions || 0)} impresiones</small>
        </div>
        <div className="detail-card">
          <span>Presupuesto</span>
          <strong>{formatMoney(campaign.budget || 0)}</strong>
          <small>{campaign.budgetType || "none"} · diario {formatMoney(campaign.dailyBudget || 0)} · lifetime {formatMoney(campaign.lifetimeBudget || 0)}</small>
        </div>
        <div className="detail-card">
          <span>Frecuencia</span>
          <strong>{compactValue(campaign.metrics?.frequency)}</strong>
          <small>Reach {compactValue(campaign.metrics?.reach || 0)}</small>
        </div>
        <div className="detail-card">
          <span>Formularios</span>
          <strong>{campaign.leadForms?.length || 0}</strong>
          <small>{campaign.leadForms?.map((form) => form.name).filter(Boolean).slice(0, 2).join(", ") || "Sin formularios asociados"}</small>
        </div>
      </div>

      <div className="signals-panel">
        <div>
          <strong>Señales de plataforma</strong>
          <span>{adsetLearning.length || adsQuality.length ? "Datos disponibles desde Meta" : "Sin señales adicionales entregadas por Meta"}</span>
        </div>
        <div className="signal-list">
          <span>Ad sets: {audiences.length}</span>
          <span>Ads: {ads.length}</span>
          <span>Ubicaciones: {placements.length}</span>
          {adsetLearning.slice(0, 4).map((item) => (
            <span key={item.id}>{item.name}: {item.learningStageInfo?.status || item.learningStageInfo?.learning_stage || "sin aprendizaje"}</span>
          ))}
          {adsQuality.slice(0, 4).map((item) => (
            <span key={item.externalId}>{item.name}: {item.qualitySignals.qualityRanking || "ranking sin dato"}</span>
          ))}
        </div>
      </div>

      <EntityTable title="Performance por audiencia / ad set" entities={audiences} empty="Sin ad sets o métricas de audiencia para esta campaña." />
      <EntityTable title="Performance por creatividad / anuncio" entities={ads} empty="Sin ads o métricas por creatividad para esta campaña." />
      <EntityTable title="Performance por ubicación" entities={placements} empty="Sin breakdown de ubicación para esta campaña." />
    </div>
  );
}
function DashboardAIAssistantPanel({
  accountIds = [],
  appIds = [],
  dateRange,
  campaigns = [],
  recommendations = []
}) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      content:
        "Hola, soy tu asistente IA de campañas. Puedes preguntarme por rendimiento, CPL, campañas con problemas o recomendaciones pendientes."
    }
  ]);

  const pendingRecommendations = recommendations.filter((item) => item.status === "pending").length;
  const highRecommendations = recommendations.filter((item) => item.severity === "high").length;

  const suggestedQuestions = [
    "¿Cuáles son las campañas con peor CPL?",
    "Resume las recomendaciones más urgentes",
    "¿Dónde debería reducir presupuesto?",
    "¿Qué campañas tienen gasto sin conversiones?"
  ];

  async function sendMessage(event, forcedText = null) {
    event?.preventDefault();

    const text = (forcedText || input).trim();
    if (!text || busy) return;

    const nextMessages = [...messages, { role: "user", content: text }];
    setMessages(nextMessages);
    setInput("");
    setBusy(true);

    try {
      const response = await askClaudeCampaignAdvisor({
        message: text,
        history: messages.slice(-6),
        accountIds,
        appIds,
        since: dateRange?.since,
        until: dateRange?.until,
        companyContext: {
          nombre: "DoctorMarket",
          objetivo: "Optimizar campañas, reducir CPL y mejorar conversión"
        }
      });

      setMessages([
        ...nextMessages,
        {
          role: "assistant",
          content: response.answer || "No recibí una respuesta válida del asistente."
        }
      ]);
    } catch (error) {
      setMessages([
        ...nextMessages,
        {
          role: "assistant",
          content:
            error.response?.data?.message ||
            "No pude responder ahora. Revisa la API o la configuración de IA."
        }
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel dashboard-ai-panel">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Asistente IA</p>
          <h2>Pregunta por campañas y recomendaciones</h2>
        </div>
        <BrainCircuit size={20} />
      </div>

      <div className="dashboard-ai-kpis">
        <StatPill label="Campañas" value={campaigns.length} />
        <StatPill label="Recomendaciones" value={recommendations.length} />
        <StatPill label="Críticas" value={highRecommendations} />
        <StatPill label="Pendientes" value={pendingRecommendations} />
      </div>

      <div className="dashboard-ai-suggestions">
        {suggestedQuestions.map((question) => (
          <button
            key={question}
            type="button"
            disabled={busy}
            onClick={(event) => sendMessage(event, question)}
          >
            {question}
          </button>
        ))}
      </div>

      <div className="dashboard-ai-messages">
        {messages.map((message, index) => (
          <div className={"dashboard-ai-message " + message.role} key={index}>
            <RichAiResponse text={message.content} />
          </div>
        ))}

        {busy && (
          <div className="dashboard-ai-message assistant">
            <p>Analizando campañas y recomendaciones...</p>
          </div>
        )}
      </div>

      <form className="dashboard-ai-form" onSubmit={sendMessage}>
        <input
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="Ej: ¿Qué debería revisar primero?"
          disabled={busy}
        />
        <button type="submit" disabled={busy || !input.trim()}>
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}

function CampaignChat({ accountIds, appIds, dateRange }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState([
    { role: "assistant", content: "Hola, soy el copiloto IA de DoctorMarket. Puedo ayudarte a leer performance, CPL, gasto diario y recomendaciones sobre las cuentas seleccionadas." }
  ]);

  async function sendMessage(event) {
    event.preventDefault();
    const text = input.trim();
    if (!text || busy) return;

    const nextMessages = [...messages, { role: "user", content: text }];
    setMessages(nextMessages);
    setInput("");
    setBusy(true);

    try {


      const response = await askClaudeCampaignAdvisor({
        message: text,
        history: messages,
        accountIds,
        appIds,
        since: dateRange?.since,
        until: dateRange?.until,
        companyContext: {
          nombre: "DoctorMarket",
          industria: "Automotriz / captación de leads",
          objetivo: "Optimizar campañas, reducir CPL y mejorar conversión"
        }
      });

      setMessages([...nextMessages, { role: "assistant", content: response.answer }]);
    } catch (error) {
      setMessages([...nextMessages, { role: "assistant", content: error.response?.data?.message || "No pude responder ahora. Revisa la API o la configuracion de IA." }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className={"campaign-chat " + (open ? "open" : "")}>
      {!open && (
        <button className="chat-fab" onClick={() => setOpen(true)} type="button">
          <MessageCircle size={22} />
          <span>IA</span>
        </button>
      )}

      {open && (
        <div className="chat-window">
          <header className="chat-header">
            <div>
              <strong>Copiloto IA</strong>
              <span>Contexto de campanas</span>
            </div>
            <button className="icon-button" onClick={() => setOpen(false)} title="Minimizar chat" type="button">
              <Minimize2 size={16} />
            </button>
          </header>

          <div className="chat-messages">
            {messages.map((message, index) => (
              <div className={"chat-message " + message.role} key={index}>
                <RichAiResponse text={message.content} />
              </div>
            ))}
            {busy && <div className="chat-message assistant"><p>Analizando contexto...</p></div>}
          </div>

          <form className="chat-form" onSubmit={sendMessage}>
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Pregunta por CPL, gasto, leads..."
              disabled={busy}
            />
            <button disabled={busy || !input.trim()} type="submit">
              <Send size={16} />
            </button>
          </form>
        </div>
      )}
    </aside>
  );
}

function DateRangeSelector({ busy, dateRange, onChange }) {
  return (
    <section className="date-range-panel">
      <div>
        <p className="eyebrow">Rango de performance</p>
        <h2>Detalle diario de campañas</h2>
      </div>
      <div className="date-range-controls">
        <label>
          <span>Desde</span>
          <input disabled={busy} max={dateRange.until} type="date" value={dateRange.since} onChange={(event) => onChange("since", event.target.value)} />
        </label>
        <label>
          <span>Hasta</span>
          <input disabled={busy} min={dateRange.since} type="date" value={dateRange.until} onChange={(event) => onChange("until", event.target.value)} />
        </label>
      </div>
    </section>
  );
}

function DailyBreakdown({ history }) {
  return (
    <div className="daily-breakdown">
      <div className="daily-breakdown-header">
        <strong>Detalle por día</strong>
        <span>{history.length} días</span>
      </div>
      <div className="daily-table">
        <div className="daily-row daily-head">
          <span>Fecha</span>
          <span>Inversión</span>
          <span>Leads</span>
          <span>CPL</span>
          <span>Clicks</span>
        </div>
        {history.length === 0 && <p className="empty-state">No hay datos diarios para el rango seleccionado.</p>}
        {history.map((row) => (
          <div className="daily-row" key={row.date}>
            <span>{row.date}</span>
            <span>{formatMoney(row.spend || 0)}</span>
            <span>{row.leads || 0}</span>
            <span>{formatMoney(row.cpl || 0)}</span>
            <span>{row.clicks || 0}</span>
          </div>
        ))}
      </div>
    </div>
  );
}


function diagnosticForUi(key, label, finding) {
  return {
    key,
    label,
    status: finding ? "attention" : "healthy",
    findings: finding ? [finding] : []
  };
}

function analyzeCampaignsForUi(campaigns = []) {
  const campaign = campaigns[0];
  if (!campaign) return { agents: [], diagnostics: [] };

  const metrics = campaign.metrics || {};
  const spend = Number(metrics.spend || 0);
  const leads = Number(metrics.leads || 0);
  const clicks = Number(metrics.clicks || 0);
  const impressions = Number(metrics.impressions || 0);
  const cpl = Number(metrics.cpl || (leads ? spend / leads : 0));
  const ctr = Number(metrics.ctr || (impressions ? clicks / impressions : 0));
  const frequency = Number(metrics.frequency || 0);
  const entities = campaign.entities || [];
  const adsets = entities.filter((entity) => entity.type === "audience");
  const ads = entities.filter((entity) => entity.type === "ad");

  const diagnostics = [
    diagnosticForUi("wasted_spend", "Gasto sin leads", spend > 0 && leads === 0 ? {
      severity: "high",
      title: campaign.name + " tiene gasto sin conversiones",
      detail: "La campaña invirtió " + formatMoney(spend) + " y no registra leads en el rango seleccionado."
    } : null),
    diagnosticForUi("cpl", "CPL sobre benchmark", cpl > 0 && cpl > 90000 ? {
      severity: "medium",
      title: "CPL elevado en " + campaign.name,
      detail: "El CPL actual es " + formatMoney(cpl) + ". Revisa presupuesto, segmentación y calidad del tráfico."
    } : null),
    diagnosticForUi("ctr", "CTR bajo", impressions > 1000 && ctr > 0 && ctr < 0.01 ? {
      severity: "medium",
      title: "CTR bajo frente al volumen de impresiones",
      detail: "CTR actual " + formatPercent(ctr) + ". Puede indicar fatiga creativa, baja relevancia o mala intención de búsqueda."
    } : null),
    diagnosticForUi("fatigue", "Fatiga creativa", frequency >= 3.5 ? {
      severity: "medium",
      title: "Frecuencia alta",
      detail: "La frecuencia es " + compactValue(frequency) + ". Evalúa rotación de creatividades y audiencias."
    } : null),
    diagnosticForUi("entities", "Ad sets / anuncios", adsets.some((item) => Number(item.spend || 0) > 0 && Number(item.leads || 0) === 0) ? {
      severity: "high",
      title: "Hay ad sets sin conversiones relevantes",
      detail: "Al menos un ad set consume inversión sin leads. Revisa la tabla de entidades en el detalle de campaña."
    } : ads.length > 1 ? {
      severity: "low",
      title: "Creativos disponibles para comparar",
      detail: "Hay " + ads.length + " anuncios asociados. Compara CTR, CPL y calidad para detectar ganadores/perdedores."
    } : null)
  ];

  const totalFindings = diagnostics.reduce((total, item) => total + item.findings.length, 0);
  const agents = [
    {
      key: "campaign_health",
      name: "Salud de campaña",
      focus: "Gasto, leads, CPL y señales de alerta.",
      status: totalFindings ? "attention" : "healthy",
      summary: totalFindings ? "Hay " + totalFindings + " hallazgo(s) para revisar en esta campaña." : "No hay alertas críticas para esta campaña."
    },
    {
      key: "budget_control",
      name: "Control de presupuesto",
      focus: "Delivery, gasto sin conversión y eficiencia.",
      status: spend > 0 && leads === 0 ? "attention" : "healthy",
      summary: spend > 0 && leads === 0 ? "Prioriza revisar gasto sin leads antes de escalar." : "El presupuesto no muestra pérdida crítica según datos actuales."
    },
    {
      key: "creative_audience",
      name: "Creatividad y audiencia",
      focus: "CTR, frecuencia, ad sets y anuncios.",
      status: frequency >= 3.5 || (impressions > 1000 && ctr < 0.01) ? "attention" : "healthy",
      summary: frequency >= 3.5 ? "Posible fatiga creativa por frecuencia alta." : "Sin señales fuertes de fatiga en el rango seleccionado."
    }
  ];

  return { agents, diagnostics };
}

function DiagnosticBoard({ diagnostics }) {
  return (
    <div className="panel diagnostics-panel">
      <div className="panel-header">
        <div>
          <p className="eyebrow">Diagnostico</p>
          <h2>Temas críticos de performance</h2>
        </div>
        <span className="count">{diagnostics.reduce((total, item) => total + item.findings.length, 0)}</span>
      </div>
      <div className="diagnostic-grid">
        {diagnostics.map((item) => (
          <article className={"diagnostic-card " + item.status} key={item.key}>
            <div className="diagnostic-card-top">
              <strong>{item.label}</strong>
              <span>{item.findings.length}</span>
            </div>
            {item.findings.length === 0 ? (
              <p>{item.status === "no_data" ? "Sin campañas reales para evaluar." : "Sin hallazgos en el rango seleccionado."}</p>
            ) : (
              <div className="diagnostic-findings">
                {item.findings.slice(0, 3).map((finding, index) => (
                  <div className={"diagnostic-finding " + finding.severity} key={finding.title + index}>
                    <strong>{finding.title}</strong>
                    <span>{finding.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

function AgentWorkspace({ analysis, busy, campaigns = [], can, recommendations, onExecute, onReview, onRun }) {
  const [selectedCampaignId, setSelectedCampaignId] = useState("");
  const selectedCampaign = campaigns.find((campaign) => campaign._id === selectedCampaignId) || campaigns[0] || null;
  const selectedCampaignIdResolved = selectedCampaign?._id || "";
  const campaignRecommendations = recommendations.filter((recommendation) => {
    const recommendationCampaignId = recommendation.campaign?._id || recommendation.campaign || recommendation.action?.payload?.campaignId;
    return String(recommendationCampaignId || "") === String(selectedCampaignIdResolved);
  });
  const scopedAnalysis = selectedCampaign ? analyzeCampaignsForUi([selectedCampaign]) : { agents: [], diagnostics: [] };
  const agents = scopedAnalysis.agents || [];

  useEffect(() => {
    if (!campaigns.length) {
      setSelectedCampaignId("");
      return;
    }
    setSelectedCampaignId((current) => campaigns.some((campaign) => campaign._id === current) ? current : campaigns[0]._id);
  }, [campaigns]);

  return (
    <section className="agents-workspace">
      <div className="panel agents-header-panel">
        <div>
          <p className="eyebrow">Motor táctico</p>
          <h2>Agentes por campaña</h2>
          <p>Selecciona una campaña asociada a tu empresa para ver solo sus diagnósticos y recomendaciones. Los usuarios ven únicamente campañas de su empresa.</p>
        </div>
        <button className="primary-action" onClick={onRun} disabled={busy || campaigns.length === 0}>
          <BrainCircuit size={18} className={busy ? "spin" : ""} />
          Ejecutar agentes
        </button>
      </div>

      <div className="agents-campaign-layout">
        <aside className="panel agents-campaign-selector">
          <div className="panel-header">
            <div>
              <p className="eyebrow">Campañas</p>
              <h2>Selecciona campaña</h2>
            </div>
            <span className="count">{campaigns.length}</span>
          </div>
          <div className="agents-campaign-list">
            {campaigns.length === 0 && <p className="empty-state">No hay campañas disponibles para tu empresa o filtro actual.</p>}
            {campaigns.map((campaign) => (
              <button className={"agents-campaign-row " + (campaign._id === selectedCampaignIdResolved ? "selected" : "")} key={campaign._id} onClick={() => setSelectedCampaignId(campaign._id)} type="button">
                <span className={"platform-dot " + (campaign.platform?.includes("Google") ? "google" : "meta")} />
                <span>
                  <strong>{campaign.name}</strong>
                  <small>{campaign.sourceAccountName || campaign.platform} · {campaign.status}</small>
                </span>
                <em>{formatMoney(campaign.metrics?.spend || 0)}</em>
              </button>
            ))}
          </div>
        </aside>

        <div className="agents-campaign-main">
          {!selectedCampaign ? (
            <div className="panel"><p className="empty-state">Selecciona una campaña para ver recomendaciones.</p></div>
          ) : (
            <>
              <div className="panel agents-selected-campaign-panel">
                <div>
                  <p className="eyebrow">Campaña seleccionada</p>
                  <h2>{selectedCampaign.name}</h2>
                  <span>{selectedCampaign.platform} · {selectedCampaign.sourceAccountName || "Sin cuenta"}</span>
                </div>
                <div className="admin-company-stat-row compact">
                  <StatPill label="Inversión" value={formatMoney(selectedCampaign.metrics?.spend || 0)} />
                  <StatPill label="Leads" value={selectedCampaign.metrics?.leads || 0} />
                  <StatPill label="CPL" value={formatMoney(selectedCampaign.metrics?.cpl || 0)} />
                  <StatPill label="CTR" value={formatPercent(selectedCampaign.metrics?.ctr)} />
                </div>
              </div>

              <DiagnosticBoard diagnostics={scopedAnalysis.diagnostics || []} />

              <div className="agent-grid">
                {agents.map((agent) => (
                  <article className={"agent-card " + agent.status} key={agent.key}>
                    <div className="agent-card-top">
                      <BrainCircuit size={20} />
                      <span>{agent.status === "attention" ? "Requiere acción" : agent.status === "healthy" ? "Sin alertas" : "Sin datos"}</span>
                    </div>
                    <h3>{agent.name}</h3>
                    <p>{agent.focus}</p>
                    <strong>{agent.summary}</strong>
                  </article>
                ))}
              </div>

              <div className="panel agents-recommendations-panel">
                <div className="panel-header">
                  <div>
                    <p className="eyebrow">Sugerencias</p>
                    <h2>Recomendaciones para esta campaña</h2>
                  </div>
                  <span className="count">{campaignRecommendations.length}</span>
                </div>
                <div className="recommendation-list">
                  {campaignRecommendations.length === 0 && <p className="empty-state">No hay recomendaciones asociadas a esta campaña. Ejecuta agentes o genera análisis IA desde el detalle de campaña.</p>}
                  {campaignRecommendations.map((recommendation) => (
                    <article className={"recommendation " + recommendation.severity} key={recommendation._id}>
                      <div className="recommendation-top">
                        <span>{recommendation.agentName || recommendation.category}</span>
                        <strong>{recommendation.status}</strong>
                      </div>
                      <h3>{recommendation.title}</h3>
                      <p>{recommendation.rationale}</p>
                      <small>{recommendation.expectedImpact}</small>
                      <div className="agent-action-preview">
                        <span>{recommendation.action?.type || "review"}</span>
                        <code>{recommendation.action?.target || "sin target"}</code>
                      </div>
                      <div className="actions">
                        {can("recommendations:review") && recommendation.status === "pending" && (
                          <>
                            <button onClick={() => onReview(recommendation._id, "approved")} disabled={busy}>
                              <Check size={16} /> Aprobar
                            </button>
                            <button className="ghost" onClick={() => onReview(recommendation._id, "rejected")} disabled={busy}>
                              <X size={16} /> Rechazar
                            </button>
                          </>
                        )}
                        {can("actions:execute") && recommendation.status === "approved" && (
                          <button onClick={() => onExecute(recommendation._id)} disabled={busy}>
                            <Play size={16} /> Ejecutar por API
                          </button>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function AccountSelector({ accounts, busy, selectedAccountIds, selectedAppIds, syncMessage, onToggle, onToggleApp }) {
  const [open, setOpen] = useState(false);

  const providerOrder = { "Meta Ads": 0, "Google Ads": 1 };

  const connectedAccounts = accounts
    .filter((account) => ["Meta Ads", "Google Ads"].includes(account.provider))
    .sort((a, b) => (providerOrder[a.provider] ?? 9) - (providerOrder[b.provider] ?? 9) || String(a.name).localeCompare(String(b.name)));

  const readyAccounts = connectedAccounts.filter(
    (account) => account.status === "active" && (account.tokenPreview || account.googleCredentialPreview)
  );

  const selectedAccounts = connectedAccounts.filter((account) =>
    selectedAccountIds.includes(account._id)
  );

  const label = selectedAccounts.length
    ? selectedAccounts.map((account) => account.name).join(", ")
    : "Seleccionar cuentas";

  return (
    <section className="account-selector-panel">
      <div className="account-selector-copy">
        <p className="eyebrow">Cuentas conectadas</p>
        <h2>Selecciona cuentas para Performance</h2>
        <span>{readyAccounts.length} de {connectedAccounts.length} cuentas listas para leer datos reales</span>
      </div>

      <div className="account-multiselect">
        <button
          className="account-multiselect-trigger"
          disabled={busy || connectedAccounts.length === 0}
          onClick={() => setOpen((current) => !current)}
          type="button"
        >
          <span>{label}</span>
          <strong>{selectedAccounts.length}</strong>
        </button>

        {open && (
          <div className="account-multiselect-menu">
            {connectedAccounts.length === 0 && (
              <p className="empty-state">Agrega una cuenta activa con token para leer datos reales.</p>
            )}

            {connectedAccounts.map((account) => {
              const selected = selectedAccountIds.includes(account._id);
              const hasCredentials = Boolean(account.tokenPreview || account.googleCredentialPreview);
              const isReady = account.status === "active" && hasCredentials;
              const statusText = !hasCredentials
                ? "Sin credenciales"
                : account.status !== "active"
                  ? "Inactiva"
                  : selected
                    ? "Seleccionada"
                    : "Lista";

              return (
                <label
                  className={"account-multiselect-option " + (selected ? "selected " : "") + (!isReady ? "disabled" : "")}
                  key={account._id}
                >
                  <input
                    checked={selected}
                    disabled={busy || !isReady}
                    onChange={() => onToggle(account._id)}
                    type="checkbox"
                  />

                  <span className={"platform-dot " + (account.provider.includes("Google") ? "google" : "meta")} />

                  <span>
                    <strong>{account.name}</strong>
                    <small>{account.companyName || "Sin empresa"} · {account.provider} · {account.accountId}</small>
                  </span>

                  <em>{statusText}</em>
                </label>
              );
            })}
          </div>
        )}
      </div>

      <div className="app-selector-list">
        {connectedAccounts.filter((account) => selectedAccountIds.includes(account._id)).map((account) => (
          <div className="app-selector-group" key={account._id + "-apps"}>
            <strong>{account.name}</strong>
            <div>
              {(account.apps || []).length === 0 && (
                <span className="app-empty">
                  {account.provider === "Google Ads"
                    ? "Google Ads no usa selector de apps en esta vista. Sincroniza la cuenta para leer campañas."
                    : "Sin apps detectadas. Sincroniza la cuenta para leer promoted_object de Meta."}
                </span>
              )}

              {(account.apps || []).map((app) => {
                const selected = selectedAppIds.includes(app.id);

                return (
                  <button
                    className={"app-toggle " + (selected ? "selected" : "")}
                    disabled={busy}
                    key={app.id}
                    onClick={() => onToggleApp(app.id)}
                    type="button"
                  >
                    <span>{app.name || app.id}</span>
                    <small>{app.campaignCount || 0} campañas</small>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {syncMessage && <p className="sync-message">{syncMessage}</p>}
    </section>
  );
}

const emptyCompanyForm = {
  name: "",
  industry: "",
  description: "",
  status: "active",
  notes: ""
};

function CompanyAdmin({ busy, setBusy, onChanged }) {
  const [companies, setCompanies] = useState([]);
  const [form, setForm] = useState(emptyCompanyForm);
  const [editingId, setEditingId] = useState(null);
  const [message, setMessage] = useState("");

  async function loadCompanies() {
    setCompanies(await fetchCompanies());
  }

  useEffect(() => {
    loadCompanies().catch(() => setMessage("No pudimos cargar las empresas."));
  }, []);

  function updateField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function editCompany(company) {
    setEditingId(company._id);
    setForm({
      name: company.name || "",
      industry: company.industry || "",
      description: company.description || company.descripcion || company.notes || "",
      status: company.status || "active",
      notes: company.notes || ""
    });
    setMessage("");
  }

  function resetForm() {
    setEditingId(null);
    setForm(emptyCompanyForm);
    setMessage("");
  }

  async function submitCompany(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      if (editingId) {
        await updateCompany(editingId, form);
        setMessage("Empresa actualizada.");
      } else {
        await createCompany(form);
        setMessage("Empresa creada.");
      }
      resetForm();
      await loadCompanies();
      await onChanged?.();
    } catch (error) {
      setMessage(error.response?.data?.message || "No pudimos guardar la empresa.");
    } finally {
      setBusy(false);
    }
  }

  async function removeCompany(company) {
    const confirmed = window.confirm("Eliminar la empresa " + company.name + "? Solo se puede eliminar si no tiene cuentas asociadas.");
    if (!confirmed) return;
    setBusy(true);
    setMessage("");
    try {
      await deleteCompany(company._id);
      await loadCompanies();
      await onChanged?.();
      if (editingId === company._id) resetForm();
      setMessage("Empresa eliminada.");
    } catch (error) {
      setMessage(error.response?.data?.message || "No pudimos eliminar la empresa.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="account-admin-grid">
      <div className="panel account-form-panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Empresas</p>
            <h2>{editingId ? "Editar empresa" : "Nueva empresa"}</h2>
          </div>
          <Users size={20} />
        </div>

        <form className="account-form" onSubmit={submitCompany}>
          <label>
            <span>Nombre empresa</span>
            <input value={form.name} onChange={(event) => updateField("name", event.target.value)} required placeholder="Empresa 1" />
          </label>
          <label>
            <span>Industria</span>
            <input value={form.industry} onChange={(event) => updateField("industry", event.target.value)} placeholder="Salud, retail, educación..." />
          </label>
          <label className="account-notes">
            <span>Descripción de la empresa</span>
            <textarea value={form.description} onChange={(event) => updateField("description", event.target.value)} placeholder="Qué vende, a quién le vende, propuesta de valor, foco comercial..." />
          </label>
          <label>
            <span>Estado</span>
            <select value={form.status} onChange={(event) => updateField("status", event.target.value)}>
              <option value="active">Activa</option>
              <option value="paused">Pausada</option>
            </select>
          </label>
          <label className="account-notes">
            <span>Notas</span>
            <textarea value={form.notes} onChange={(event) => updateField("notes", event.target.value)} placeholder="Contexto comercial o responsable" />
          </label>

          {message && <p className="account-message">{message}</p>}

          <div className="account-form-actions">
            <button className="primary-action" disabled={busy} type="submit">
              {editingId ? <Save size={16} /> : <Plus size={16} />}
              {editingId ? "Guardar empresa" : "Crear empresa"}
            </button>
            {editingId && <button className="secondary-action" onClick={resetForm} type="button">Cancelar</button>}
          </div>
        </form>
      </div>

      <div className="panel account-list-panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Clientes</p>
            <h2>Empresas registradas</h2>
          </div>
          <span className="count">{companies.length}</span>
        </div>
        <div className="account-list">
          {companies.length === 0 && <p className="empty-state">Crea una empresa para asociar cuentas y usuarios.</p>}
          {companies.map((company) => (
            <article className="account-card" key={company._id}>
              <div>
                <span className="platform-dot google" />
                <strong>{company.name}</strong>
                <small>{company.industry || "Sin industria"}</small>
              </div>
              <div className="account-meta">
                <span>{company.status}</span>
                <span>{company.description || company.notes || "Sin descripción"}</span>
              </div>
              <div className="account-card-actions">
                <button className="icon-button" onClick={() => editCompany(company)} title="Editar empresa"><Pencil size={16} /></button>
                <button className="icon-button danger" onClick={() => removeCompany(company)} title="Eliminar empresa"><Trash2 size={16} /></button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const emptyAccountForm = {
  provider: "Meta Ads",
  name: "",
  accountId: "",
  companyId: "",
  businessId: "",
  managerCustomerId: "",
  currency: "CLP",
  timezone: "America/Santiago",
  status: "active",
  accessToken: "",
  developerToken: "",
  clientId: "",
  clientSecret: "",
  refreshToken: "",
  notes: ""
};

function AdminWorkspace({ busy, can, campaigns = [], setBusy }) {
  const [tab, setTab] = useState("campaigns");
  const [companies, setCompanies] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [adminCampaigns, setAdminCampaigns] = useState([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState("");
  const [companyForm, setCompanyForm] = useState(emptyCompanyForm);
  const [editingCompanyId, setEditingCompanyId] = useState(null);
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [loadingContext, setLoadingContext] = useState(true);
  const canEditCompanies = can("profiles:manage");
  const canManageAccounts = can("accounts:manage");

  async function loadAdminContext() {
    setLoadingContext(true);
    try {
      const [nextCompanies, nextAccounts, nextProfiles] = await Promise.all([
        (canEditCompanies || canManageAccounts) ? fetchCompanies() : Promise.resolve([]),
        canManageAccounts ? fetchAccounts() : Promise.resolve([]),
        canEditCompanies ? fetchProfiles() : Promise.resolve([])
      ]);

      setCompanies(nextCompanies);
      setAccounts(nextAccounts);
      setProfiles(nextProfiles);
      setAdminCampaigns([]);
      setSelectedCompanyId((current) => current && nextCompanies.some((company) => company._id === current) ? current : nextCompanies[0]?._id || "");
    } finally {
      setLoadingContext(false);
    }
  }

  useEffect(() => {
    loadAdminContext().catch(() => setMessage("No pudimos cargar el contexto de administración."));
  }, []);

  useEffect(() => {
    if (tab === "users" && !canEditCompanies) setTab("campaigns");
  }, [tab, canEditCompanies]);

  const sourceCampaigns = adminCampaigns.length ? adminCampaigns : campaigns;
  const selectedCompany = companies.find((company) => company._id === selectedCompanyId) || null;
  const companyAccounts = accounts.filter((account) => account.companyId === selectedCompanyId);
  const companyAccountIds = new Set(companyAccounts.map((account) => account._id));
  const companyCampaigns = sourceCampaigns.filter((campaign) => companyAccountIds.has(campaign.sourceAccountId));
  const companyProfiles = profiles.filter((profile) => (profile.companyIds || (profile.companyId ? [profile.companyId] : [])).includes(selectedCompanyId));

  const companyStats = companies.map((company) => {
    const relatedAccounts = accounts.filter((account) => account.companyId === company._id);
    const relatedAccountIds = new Set(relatedAccounts.map((account) => account._id));
    const relatedProfiles = profiles.filter((profile) => (profile.companyIds || (profile.companyId ? [profile.companyId] : [])).includes(company._id));
    const relatedCampaigns = sourceCampaigns.filter((campaign) => relatedAccountIds.has(campaign.sourceAccountId));

    return {
      ...company,
      accounts: relatedAccounts.length,
      campaigns: relatedCampaigns.length,
      profiles: relatedProfiles.length,
      spend: relatedCampaigns.reduce((sum, campaign) => sum + (campaign.metrics?.spend || 0), 0)
    };
  });

  function editSelectedCompany(company) {
    setEditingCompanyId(company._id);
    setCompanyForm({
      name: company.name || "",
      industry: company.industry || "",
      description: company.description || company.descripcion || company.notes || "",
      status: company.status || "active",
      notes: company.notes || ""
    });
    setCompanyModalOpen(true);
    setMessage("");
  }

  function openNewCompanyModal() {
    setEditingCompanyId(null);
    setCompanyForm(emptyCompanyForm);
    setCompanyModalOpen(true);
    setMessage("");
  }

  function resetCompanyForm() {
    setEditingCompanyId(null);
    setCompanyForm(emptyCompanyForm);
    setCompanyModalOpen(false);
  }

  async function submitCompany(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const saved = editingCompanyId
        ? await updateCompany(editingCompanyId, companyForm)
        : await createCompany(companyForm);
      setMessage(editingCompanyId ? "Empresa actualizada." : "Empresa creada.");
      resetCompanyForm();
      await loadAdminContext();
      setSelectedCompanyId(saved?._id || editingCompanyId || selectedCompanyId);
    } catch (error) {
      setMessage(error.response?.data?.message || "No pudimos guardar la empresa.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {loadingContext && <ViewLoadingBanner message={getViewLoadingMessage("accounts")} />}
      <section className="admin-company-workspace simplified">
      <aside className="panel admin-company-sidebar">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Empresas</p>
            <h2>Lista de empresas</h2>
          </div>
          <span className="count">{companies.length}</span>
        </div>

        {canEditCompanies && (
          <button className="primary-action admin-new-company-button" onClick={openNewCompanyModal} disabled={busy} type="button">
            <Plus size={16} />
            Nueva empresa
          </button>
        )}

        {message && <p className="account-message">{message}</p>}

        <div className="admin-company-list">
          {companyStats.length === 0 && <p className="empty-state">No hay una empresa asociada a tu perfil.</p>}
          {companyStats.map((company) => (
            <button className={"admin-company-row " + (company._id === selectedCompanyId ? "selected" : "")} key={company._id} onClick={() => setSelectedCompanyId(company._id)} type="button">
              <strong>{company.name}</strong>
              <span>{company.industry || "Sin industria"}</span>
              <small>{company.campaigns} campañas · {company.profiles} usuarios · {formatMoney(company.spend)}</small>
            </button>
          ))}
        </div>
      </aside>

      <div className="admin-company-main">
        <div className="panel admin-company-header-panel">
          <div>
            <p className="eyebrow">Empresa seleccionada</p>
            <h2>{selectedCompany?.name || "Selecciona una empresa"}</h2>
            <p>{selectedCompany?.description || selectedCompany?.notes || "Elige una empresa de la lista para ver sus campañas y usuarios."}</p>
          </div>
          <div className="admin-company-stat-row">
            <StatPill label="Campañas" value={companyCampaigns.length} />
            <StatPill label="Cuentas" value={companyAccounts.length} />
            <StatPill label="Usuarios" value={companyProfiles.length} />
            <StatPill label="Inversión" value={formatMoney(companyCampaigns.reduce((sum, campaign) => sum + (campaign.metrics?.spend || 0), 0))} />
          </div>
          {selectedCompany && canEditCompanies && <button className="secondary-action" onClick={() => editSelectedCompany(selectedCompany)} type="button"><Pencil size={16} /> Editar empresa</button>}
        </div>

        <div className="admin-tabs">
          {canManageAccounts && <button className={tab === "campaigns" ? "active" : ""} onClick={() => setTab("campaigns")} type="button">Campañas</button>}
          {canEditCompanies && <button className={tab === "users" ? "active" : ""} onClick={() => setTab("users")} type="button">Usuarios</button>}
        </div>

        {!selectedCompany && <div className="panel"><p className="empty-state">Crea o selecciona una empresa para continuar.</p></div>}

        {selectedCompany && tab === "campaigns" && canManageAccounts && (
          <CompanyCampaignAdmin
            accounts={companyAccounts}
            busy={busy}
            campaigns={companyCampaigns}
            canManageProfiles={canEditCompanies}
            companyId={selectedCompanyId}
            setBusy={setBusy}
            onChanged={loadAdminContext}
          />
        )}
        {selectedCompany && tab === "users" && canEditCompanies && <ProfileAdmin busy={busy} companyFilterId={selectedCompanyId} setBusy={setBusy} onChanged={loadAdminContext} />}
      </div>
    </section>

      {companyModalOpen && (
        <div className="admin-modal-backdrop" role="dialog" aria-modal="true">
          <section className="admin-company-modal">
            <header className="campaign-modal-header">
              <div>
                <p className="eyebrow">Empresas</p>
                <h2>{editingCompanyId ? "Editar empresa" : "Crear nueva empresa"}</h2>
              </div>
              <button className="icon-button" onClick={resetCompanyForm} title="Cerrar" type="button">
                <X size={18} />
              </button>
            </header>

            <form className="account-form" onSubmit={submitCompany}>
              <label>
                <span>Nombre empresa</span>
                <input value={companyForm.name} onChange={(event) => setCompanyForm({ ...companyForm, name: event.target.value })} placeholder="Empresa 1" required />
              </label>
              <label>
                <span>Industria</span>
                <input value={companyForm.industry} onChange={(event) => setCompanyForm({ ...companyForm, industry: event.target.value })} placeholder="Salud, retail, educación..." />
              </label>
              <label className="account-notes">
                <span>Descripción / contexto de negocio</span>
                <textarea value={companyForm.description} onChange={(event) => setCompanyForm({ ...companyForm, description: event.target.value })} placeholder="Qué vende, a quién le vende, propuesta de valor y foco comercial" />
              </label>
              <label>
                <span>Estado</span>
                <select value={companyForm.status} onChange={(event) => setCompanyForm({ ...companyForm, status: event.target.value })}>
                  <option value="active">Activa</option>
                  <option value="paused">Pausada</option>
                </select>
              </label>
              <label className="account-notes">
                <span>Notas</span>
                <textarea value={companyForm.notes} onChange={(event) => setCompanyForm({ ...companyForm, notes: event.target.value })} placeholder="Responsable, condiciones comerciales o información útil para la IA" />
              </label>

              <div className="account-form-actions">
                <button className="primary-action" disabled={busy} type="submit">
                  {editingCompanyId ? <Save size={16} /> : <Plus size={16} />}
                  {editingCompanyId ? "Guardar empresa" : "Crear empresa"}
                </button>
                <button className="secondary-action" onClick={resetCompanyForm} type="button">Cancelar</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  );
}

function CompanyCampaignAdmin({ accounts = [], campaigns = [], busy, canManageProfiles, companyId, setBusy, onChanged }) {
  const [showAdd, setShowAdd] = useState(false);
  const campaignsByAccount = campaigns.reduce((acc, campaign) => {
    const key = campaign.sourceAccountId || "sin-cuenta";
    acc[key] ||= [];
    acc[key].push(campaign);
    return acc;
  }, {});

  return (
    <section className="company-campaign-admin">
      <div className="panel company-campaign-panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Campañas</p>
            <h2>Campañas asociadas a la empresa</h2>
          </div>
          <button className="primary-action" onClick={() => setShowAdd((current) => !current)} type="button">
            <Plus size={16} />
            {showAdd ? "Ocultar formulario" : "Agregar campaña"}
          </button>
        </div>

        {showAdd && (
          <div className="company-add-panel">
            <p className="empty-state">Para agregar una campaña, conecta la cuenta publicitaria de Meta Ads o Google Ads asociada a esta empresa. Luego sincroniza para traer sus campañas reales.</p>
            <AccountAdmin
              busy={busy}
              canManageProfiles={canManageProfiles}
              companyFilterId={companyId}
              compactMode
              onChanged={onChanged}
              setBusy={setBusy}
            />
          </div>
        )}

        <div className="company-campaign-list">
          {accounts.length === 0 && <p className="empty-state">Esta empresa todavía no tiene campañas ni cuentas publicitarias asociadas.</p>}
          {accounts.map((account) => {
            const accountCampaigns = campaignsByAccount[account._id] || [];
            return (
              <article className="company-account-campaign-card" key={account._id}>
                <div className="company-account-campaign-head">
                  <span className={"platform-dot " + (account.provider?.includes("Google") ? "google" : "meta")} />
                  <div>
                    <strong>{account.name}</strong>
                    <small>{account.provider} · {account.accountId}</small>
                  </div>
                  <em>{accountCampaigns.length} campañas</em>
                </div>

                <div className="company-campaign-table">
                  {accountCampaigns.length === 0 && <p className="empty-state">Sin campañas sincronizadas para esta cuenta.</p>}
                  {accountCampaigns.slice(0, 12).map((campaign) => (
                    <div className="company-campaign-row" key={campaign._id}>
                      <span>{campaign.name}</span>
                    </div>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function AccountAdmin({ busy, setBusy, canManageProfiles, companyFilterId = "", compactMode = false, onChanged }) {
  const [accounts, setAccounts] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [form, setForm] = useState(emptyAccountForm);
  const [editingId, setEditingId] = useState(null);
  const [message, setMessage] = useState("");
  const [testingId, setTestingId] = useState(null);
  const visibleAccounts = companyFilterId ? accounts.filter((account) => account.companyId === companyFilterId) : accounts;

  async function loadAccounts() {
    const [nextAccounts, nextCompanies] = await Promise.all([
      fetchAccounts(),
      canManageProfiles ? fetchCompanies() : Promise.resolve([])
    ]);
    setAccounts(nextAccounts);
    setCompanies(nextCompanies);
  }

  useEffect(() => {
    loadAccounts().catch(() => setMessage("No pudimos cargar las cuentas."));
  }, []);

  useEffect(() => {
    if (!companyFilterId || editingId) return;
    setForm((current) => ({ ...current, companyId: companyFilterId }));
  }, [companyFilterId, editingId]);

  function updateField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function editAccount(account) {
    setEditingId(account._id);
    setForm({
      provider: account.provider,
      name: account.name,
      accountId: account.accountId,
      companyId: account.companyId || "",
      businessId: account.businessId || "",
      managerCustomerId: account.managerCustomerId || "",
      currency: account.currency || "USD",
      timezone: account.timezone || "America/Santiago",
      status: account.status || "active",
      accessToken: "",
      developerToken: "",
      clientId: "",
      clientSecret: "",
      refreshToken: "",
      notes: account.notes || ""
    });
    setMessage("");
  }

  function resetForm() {
    setEditingId(null);
    setForm(emptyAccountForm);
    setMessage("");
  }

  async function submitAccount(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");

    try {
      const payload = { ...form };
      ["accessToken", "developerToken", "clientId", "clientSecret", "refreshToken", "managerCustomerId", "businessId", "companyId"].forEach((key) => {
        if (!payload[key]) delete payload[key];
      });
      if (editingId) {
        await updateAccount(editingId, payload);
        setMessage("Cuenta actualizada.");
      } else {
        await createAccount(payload);
        setMessage("Cuenta creada.");
      }
      resetForm();
      await loadAccounts();
      await onChanged?.();
    } catch (error) {
      setMessage(error.response?.data?.message || "No pudimos guardar la cuenta.");
    } finally {
      setBusy(false);
    }
  }

  async function testConnection(account) {
    setTestingId(account._id);
    setMessage("");
    try {
      const result = await testAccountConnection(account._id);
      const counts = result.counts;
      setMessage(counts
        ? result.message + " Campañas: " + counts.campaigns + ", ad sets: " + counts.adsets + ", ads: " + counts.ads + ", insights: " + counts.insightRows + "."
        : result.message || "Conexión probada.");
    } catch (error) {
      const data = error.response?.data || {};
      setMessage((data.message || "No pudimos probar la conexión.") + (data.code ? " Código: " + data.code : "") + (data.fbtraceId ? " Trace: " + data.fbtraceId : ""));
    } finally {
      setTestingId(null);
    }
  }

  async function removeAccount(account) {
    const confirmed = window.confirm("Eliminar la cuenta " + account.name + "? Esta acción quitará la conexión de DoctorMarket.");
    if (!confirmed) return;

    setBusy(true);
    setMessage("");
    try {
      await deleteAccount(account._id);
      await loadAccounts();
      await onChanged?.();
      if (editingId === account._id) resetForm();
      setMessage("Cuenta eliminada.");
    } catch (error) {
      setMessage(error.response?.data?.message || "No pudimos eliminar la cuenta.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="account-admin-grid">
      <div className="panel account-form-panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Conexiones</p>
            <h2>{compactMode ? "Agregar campaña" : editingId ? "Editar cuenta" : "Nueva cuenta"}</h2>
          </div>
          <Settings size={20} />
        </div>

        <form className="account-form" onSubmit={submitAccount}>
          {canManageProfiles && (
            <label>
              <span>Empresa</span>
              <select value={form.companyId} onChange={(event) => updateField("companyId", event.target.value)}>
                <option value="">Sin empresa asignada</option>
                {companies.map((company) => <option key={company._id} value={company._id}>{company.name}</option>)}
              </select>
            </label>
          )}

          <label>
            <span>Proveedor</span>
            <select value={form.provider} onChange={(event) => setForm({ ...emptyAccountForm, provider: event.target.value, companyId: form.companyId, name: form.name, currency: form.currency, timezone: form.timezone, status: form.status, notes: form.notes })}>
              <option>Meta Ads</option>
              <option>Google Ads</option>
            </select>
          </label>
          <label>
            <span>Nombre interno</span>
            <input value={form.name} onChange={(event) => updateField("name", event.target.value)} required placeholder={form.provider === "Google Ads" ? "Clínica Centro - Google" : "Clínica Centro - Meta"} />
          </label>
          <label>
            <span>{form.provider === "Google Ads" ? "Customer ID" : "Account ID"}</span>
            <input value={form.accountId} onChange={(event) => updateField("accountId", event.target.value)} required placeholder={form.provider === "Google Ads" ? "123-456-7890" : "act_1234567890"} />
          </label>
          {form.provider === "Meta Ads" && (
            <label>
              <span>Business ID</span>
              <input value={form.businessId} onChange={(event) => updateField("businessId", event.target.value)} placeholder="Opcional" />
            </label>
          )}
          {form.provider === "Google Ads" && (
            <label>
              <span>Manager Customer ID</span>
              <input value={form.managerCustomerId} onChange={(event) => updateField("managerCustomerId", event.target.value)} placeholder="Opcional MCC" />
            </label>
          )}
          <label>
            <span>Moneda</span>
            <input value={form.currency} onChange={(event) => updateField("currency", event.target.value)} placeholder="CLP" />
          </label>
          <label>
            <span>Zona horaria</span>
            <input value={form.timezone} onChange={(event) => updateField("timezone", event.target.value)} placeholder="America/Santiago" />
          </label>
          <label>
            <span>Estado</span>
            <select value={form.status} onChange={(event) => updateField("status", event.target.value)}>
              <option value="active">Activa</option>
              <option value="paused">Pausada</option>
              <option value="needs_attention">Requiere atención</option>
            </select>
          </label>
          {form.provider === "Meta Ads" && (
            <label>
              <span>Access token</span>
              <input value={form.accessToken} onChange={(event) => updateField("accessToken", event.target.value)} placeholder={editingId ? "Dejar vacío para mantener el actual" : "Token de Meta Marketing API"} type="password" />
            </label>
          )}
          {form.provider === "Google Ads" && (
            <>
              <label>
                <span>Developer token</span>
                <input value={form.developerToken} onChange={(event) => updateField("developerToken", event.target.value)} placeholder={editingId ? "Dejar vacío para mantener el actual" : "Developer token de Google Ads"} type="password" />
              </label>
              <label>
                <span>OAuth Client ID</span>
                <input value={form.clientId} onChange={(event) => updateField("clientId", event.target.value)} placeholder="Client ID" />
              </label>
              <label>
                <span>OAuth Client Secret</span>
                <input value={form.clientSecret} onChange={(event) => updateField("clientSecret", event.target.value)} placeholder={editingId ? "Dejar vacío para mantener el actual" : "Client secret"} type="password" />
              </label>
              <label>
                <span>Refresh token</span>
                <input value={form.refreshToken} onChange={(event) => updateField("refreshToken", event.target.value)} placeholder={editingId ? "Dejar vacío para mantener el actual" : "Refresh token OAuth"} type="password" />
              </label>
            </>
          )}
          <label className="account-notes">
            <span>Notas</span>
            <textarea value={form.notes} onChange={(event) => updateField("notes", event.target.value)} placeholder="Responsable, permisos, observaciones" />
          </label>

          {message && <p className="account-message">{message}</p>}

          <div className="account-form-actions">
            <button className="primary-action" disabled={busy} type="submit">
              {editingId ? <Save size={16} /> : <Plus size={16} />}
              {compactMode ? "Agregar campaña" : editingId ? "Guardar cambios" : "Agregar cuenta"}
            </button>
            {editingId && <button className="secondary-action" onClick={resetForm} type="button">Cancelar</button>}
          </div>
        </form>
      </div>

      {!compactMode && <div className="panel account-list-panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Cuentas</p>
            <h2>Conexiones registradas</h2>
          </div>
          <span className="count">{visibleAccounts.length}</span>
        </div>

        <div className="account-list">
          {visibleAccounts.length === 0 && <p className="empty-state">Aún no hay cuentas conectadas para esta empresa.</p>}
          {visibleAccounts.map((account) => (
            <article className="account-card" key={account._id}>
              <div>
                <span className={"platform-dot " + (account.provider.includes("Google") ? "google" : "meta")} />
                <strong>{account.name}</strong>
                <small>{account.companyName || "Sin empresa"} · {account.provider} · {account.accountId}</small>
              </div>
              <div className="account-meta">
                <span>{account.status}</span>
                <span>{account.currency || "Sin moneda"}</span>
                <span>{account.tokenPreview ? "Token " + account.tokenPreview : account.googleCredentialPreview ? "OAuth " + account.googleCredentialPreview : "Sin credenciales"}</span>
              </div>
              <div className="account-card-actions">
                <button className="icon-button" onClick={() => testConnection(account)} title="Probar conexión" disabled={testingId === account._id}>{testingId === account._id ? <Activity className="spin" size={16} /> : <RefreshCcw size={16} />}</button>
                <button className="icon-button" onClick={() => editAccount(account)} title="Editar cuenta"><Pencil size={16} /></button>
                <button className="icon-button danger" onClick={() => removeAccount(account)} title="Eliminar cuenta"><Trash2 size={16} /></button>
              </div>
            </article>
          ))}
        </div>
      </div>}
    </section>
  );
}


const emptyProfileForm = {
  uid: "",
  email: "",
  name: "",
  password: "",
  role: "agency_viewer",
  companyId: "",
  status: "active"
};

function ProfileAdmin({ busy, setBusy, companyFilterId = "", onChanged }) {
  const [profiles, setProfiles] = useState([]);
  const [roles, setRoles] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [form, setForm] = useState(emptyProfileForm);
  const [editingId, setEditingId] = useState(null);
  const [message, setMessage] = useState("");
  const visibleProfiles = companyFilterId ? profiles.filter((profile) => String(profile.companyId || profile.companyIds?.[0] || "") === String(companyFilterId)) : profiles;

  async function loadProfiles() {
    const [nextProfiles, nextRoles, nextCompanies] = await Promise.all([fetchProfiles(), fetchRoles(), fetchCompanies()]);
    setProfiles(nextProfiles);
    setRoles(nextRoles);
    setCompanies(nextCompanies);
  }

  useEffect(() => {
    loadProfiles().catch(() => setMessage("No pudimos cargar los perfiles."));
  }, []);

  useEffect(() => {
    if (!companyFilterId || editingId) return;
    setForm((current) => ({
      ...current,
      companyId: current.companyId || companyFilterId
    }));
  }, [companyFilterId, editingId]);

  function updateField(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function editProfile(profile) {
    setEditingId(profile.uid || profile._id);
    setForm({
      uid: profile.uid || profile._id,
      email: profile.email || "",
      name: profile.name || "",
      role: profile.role || "agency_viewer",
      companyId: profile.companyId || profile.companyIds?.[0] || "",
      password: "",
      status: profile.status || "active"
    });
    setMessage("");
  }

  function resetForm() {
    setEditingId(null);
    setForm({ ...emptyProfileForm, companyId: companyFilterId || "" });
  }

  function setProfileCompany(companyId) {
    setForm((current) => ({ ...current, companyId }));
  }


  async function submitProfile(event) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const payload = {
        ...form,
        uid: editingId ? form.uid : undefined,
        password: editingId ? undefined : form.password,
        companyId: form.companyId,
        companyIds: form.companyId ? [form.companyId] : []
      };
      if (editingId) {
        await updateProfile(editingId, payload);
        setMessage("Perfil actualizado.");
      } else {
        await createProfile(payload);
        setMessage("Usuario creado en Firebase Auth y perfil asignado.");
      }
      resetForm();
      await loadProfiles();
      await onChanged?.();
    } catch (error) {
      setMessage(error.response?.data?.message || "No pudimos guardar el perfil.");
    } finally {
      setBusy(false);
    }
  }

  async function removeProfile(profile) {
    const id = profile.uid || profile._id;
    const confirmed = window.confirm("Eliminar el perfil de " + profile.email + "?");
    if (!confirmed) return;
    setBusy(true);
    try {
      await deleteProfile(id);
      await loadProfiles();
      await onChanged?.();
      setMessage("Perfil eliminado.");
    } catch (error) {
      setMessage(error.response?.data?.message || "No pudimos eliminar el perfil.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="account-admin-grid">
      <div className="panel account-form-panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Perfiles</p>
            <h2>{editingId ? "Editar perfil" : "Nuevo perfil"}</h2>
          </div>
          <Users size={20} />
        </div>

        <form className="account-form" onSubmit={submitProfile}>
          <label>
            <span>Email</span>
            <input value={form.email} onChange={(event) => updateField("email", event.target.value)} required placeholder="usuario@empresa.com" type="email" />
          </label>
          <label>
            <span>Nombre</span>
            <input value={form.name} onChange={(event) => updateField("name", event.target.value)} placeholder="Nombre visible" />
          </label>
          {editingId && (
            <label>
              <span>UID Firebase</span>
              <input value={form.uid} disabled readOnly />
            </label>
          )}
          {!editingId && (
            <label>
              <span>Contraseña temporal</span>
              <input value={form.password} onChange={(event) => updateField("password", event.target.value)} minLength={6} required placeholder="Mínimo 6 caracteres" type="password" />
              <small>El usuario podrá entrar con esta contraseña y luego cambiarla desde Firebase si lo necesitas.</small>
            </label>
          )}
          <label>
            <span>Perfil</span>
            <select value={form.role} onChange={(event) => updateField("role", event.target.value)}>
              {roles.map((role) => <option key={role.key} value={role.key}>{role.label}</option>)}
            </select>
          </label>
          <label>
            <span>Empresa asignada</span>
            <select value={form.companyId || ""} onChange={(event) => setProfileCompany(event.target.value)} required>
              <option value="">Selecciona una empresa</option>
              {companies.map((company) => (
                <option key={company._id} value={company._id}>{company.name}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Estado</span>
            <select value={form.status} onChange={(event) => updateField("status", event.target.value)}>
              <option value="active">Activo</option>
              <option value="disabled">Deshabilitado</option>
            </select>
          </label>

          {message && <p className="account-message">{message}</p>}

          <div className="account-form-actions">
            <button className="primary-action" disabled={busy} type="submit">
              {editingId ? <Save size={16} /> : <Plus size={16} />}
              {editingId ? "Guardar perfil" : "Crear usuario"}
            </button>
            {editingId && <button className="secondary-action" onClick={resetForm} type="button">Cancelar</button>}
          </div>
        </form>
      </div>

      <div className="panel account-list-panel">
        <div className="panel-header">
          <div>
            <p className="eyebrow">Usuarios</p>
            <h2>Perfiles registrados</h2>
          </div>
          <span className="count">{visibleProfiles.length}</span>
        </div>
        <div className="account-list">
          {visibleProfiles.map((profile) => (
            <article className="account-card" key={profile.uid || profile._id}>
              <div>
                <span className="platform-dot meta" />
                <strong>{profile.name || profile.email}</strong>
                <small>{profile.email}</small>
              </div>
              <div className="account-meta">
                <span>{profile.roleLabel}</span>
                <span>{profile.status}</span>
                <span>{profile.companyNames?.join(", ") || "Sin empresa"}</span>
              </div>
              <div className="account-card-actions">
                <button className="icon-button" onClick={() => editProfile(profile)} title="Editar perfil"><Pencil size={16} /></button>
                <button className="icon-button danger" onClick={() => removeProfile(profile)} title="Eliminar perfil"><Trash2 size={16} /></button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

function getLoginErrorMessage(error) {
  const code = error.code || error.response?.data?.code;

  if (code === "auth/invalid-credential" || code === "auth/wrong-password") {
    return "Email o contraseña incorrectos.";
  }

  if (code === "auth/user-not-found") {
    return "No existe un usuario con ese email en Firebase Auth.";
  }

  if (code === "auth/too-many-requests") {
    return "Demasiados intentos. Espera un momento y vuelve a probar.";
  }

  if (code === "auth/operation-not-allowed") {
    return "Email/Password no está habilitado en Firebase Authentication.";
  }

  if (code === "SESSION_ALREADY_ACTIVE" || code === "SESSION_ACTIVE_ELSEWHERE") {
    return "Esta cuenta ya tiene una sesión activa. Cierra la sesión anterior antes de ingresar nuevamente.";
  }

  if (error.response?.data?.message) {
    return error.response.data.message;
  }

  return error.message || "No pudimos iniciar sesión";
}

function LoginScreen({ busy, firebaseEnabled, onLogin }) {
  const [credentials, setCredentials] = useState({
    email: firebaseEnabled ? "" : "demo@empresa.com",
    password: firebaseEnabled ? "" : "demo2026"
  });
  const [error, setError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    try {
      await onLogin(credentials);
    } catch (loginError) {
      setError(getLoginErrorMessage(loginError));
    }
  }

  return (
    <main className="login-screen">
      <section className="login-hero">
        <div className="login-copy">
          <div className="login-logo">
            <div className="login-logo-mark">
              <Stethoscope size={26} />
            </div>
            <strong>DoctorMarket</strong>
          </div>

          <p className="login-kicker">Inteligencia de performance para salud</p>
          <h1>Decisiones de marketing clínico con control, trazabilidad y velocidad.</h1>
          <p className="login-subtitle">
            Centraliza campañas, audita inversión y convierte señales de Meta Ads y Google Ads en acciones aprobables por tu equipo.
          </p>

          <div className="login-proof-grid" aria-label="Capacidades principales">
            <div>
              <LineChart size={20} />
              <span>Performance</span>
            </div>
            <div>
              <BrainCircuit size={20} />
              <span>Agentes</span>
            </div>
            <div>
              <ShieldCheck size={20} />
              <span>Auditoría</span>
            </div>
          </div>
        </div>

        <section className="login-panel" aria-label="Acceso a DoctorMarket">
          <div className="login-panel-header">
            <p className="eyebrow">Acceso privado</p>
            <h2>Ingresa a tu cuenta</h2>
          </div>

          <form className="login-form" onSubmit={handleSubmit}>
            <label>
              <span>Email corporativo</span>
              <div className="input-wrap">
                <Mail size={18} />
                <input
                  autoComplete="email"
                  inputMode="email"
                  onChange={(event) => setCredentials({ ...credentials, email: event.target.value })}
                  required
                  type="email"
                  value={credentials.email}
                />
              </div>
            </label>

            <label>
              <span>Contraseña</span>
              <div className="input-wrap">
                <Lock size={18} />
                <input
                  autoComplete="current-password"
                  onChange={(event) => setCredentials({ ...credentials, password: event.target.value })}
                  required
                  type="password"
                  value={credentials.password}
                />
              </div>
            </label>

            {error && <p className="form-error">{error}</p>}

            <button className="login-submit" disabled={busy} type="submit">
              {busy ? <Activity className="spin" size={18} /> : <ArrowRight size={18} />}
              Entrar a DoctorMarket
            </button>
          </form>

          {!firebaseEnabled && (
            <p className="login-note">
              Modo demo activo. Configura Firebase en .env para usar usuarios reales.
            </p>
          )}
        </section>
      </section>
    </main>
  );
}

function Metric({ icon: Icon, label, value }) {
  return (
    <article className="metric">
      <Icon size={20} />
      <span>{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

export default App;
