import express from "express";
import { askClaudeCampaignAdvisor, suggestCampaignImprovements } from "../services/claudeService.js";
import { requirePermission } from "../lib/roles.js";
import { clearDashboardCache } from "./dashboard.js";

const router = express.Router();


function uniqueValues(values = []) {
    return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))];
}

async function buildCompanyContextFromSelection(store, { user, accountIds = [], companyContext = {} }) {
    const [accounts, companies] = await Promise.all([
        store.getAccounts({ user }),
        store.getCompanies({ user })
    ]);

    const requested = new Set(Array.isArray(accountIds) ? accountIds : String(accountIds || "").split(",").map((id) => id.trim()).filter(Boolean));
    const selectedAccounts = requested.size
        ? accounts.filter((account) => requested.has(account._id))
        : accounts;
    const selectedCompanyIds = uniqueValues(selectedAccounts.map((account) => account.companyId));
    const selectedCompanies = companies.filter((company) => selectedCompanyIds.includes(company._id));

    if (!selectedCompanies.length) {
        return {
            nombre: companyContext.nombre || companyContext.name || "DoctorMarket",
            industria: companyContext.industria || companyContext.industry || "Performance marketing",
            objetivo: companyContext.objetivo || companyContext.objective || "Optimizar inversión publicitaria, CPL, conversión y generación de leads",
            notas: companyContext.notas || companyContext.notes || null,
            empresasSeleccionadas: [],
            cuentasSeleccionadas: selectedAccounts.map((account) => ({
                id: account._id,
                nombre: account.name,
                proveedor: account.provider,
                empresa: account.companyName || "Sin empresa"
            }))
        };
    }

    const companyNames = selectedCompanies.map((company) => company.name);
    const industries = uniqueValues(selectedCompanies.map((company) => company.industry));
    const descriptions = uniqueValues(selectedCompanies.map((company) => company.description || company.descripcion || company.notes));

    return {
        ...companyContext,
        nombre: selectedCompanies.length === 1 ? selectedCompanies[0].name : companyNames.join(", "),
        industria: industries.join(", ") || companyContext.industria || companyContext.industry || "Performance marketing",
        objetivo: companyContext.objetivo || companyContext.objective || "Optimizar campañas de acuerdo al contexto comercial de la empresa, no solo a métricas de medios.",
        descripcion: descriptions.join("\n\n") || companyContext.descripcion || companyContext.description || null,
        notas: descriptions.join("\n\n") || companyContext.notas || companyContext.notes || null,
        empresasSeleccionadas: selectedCompanies.map((company) => ({
            id: company._id,
            nombre: company.name,
            industria: company.industry || null,
            descripcion: company.description || company.descripcion || company.notes || null,
            estado: company.status || null
        })),
        cuentasSeleccionadas: selectedAccounts.map((account) => ({
            id: account._id,
            nombre: account.name,
            proveedor: account.provider,
            empresaId: account.companyId || null,
            empresa: account.companyName || "Sin empresa"
        }))
    };
}


function truncateText(value = "", max = 900) {
    const text = String(value || "").trim();
    return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

function buildCampaignRecommendation({ campaign, question, answer }) {
    const lower = answer.toLowerCase();
    const highSignals = ["urgente", "alto riesgo", "pausar", "reducir", "sin conversion", "sin conversión"].some((term) => lower.includes(term));
    const budgetSignals = ["presupuesto", "gasto", "inversión", "puja", "bid"].some((term) => lower.includes(term));
    const creativeSignals = ["creativ", "mensaje", "copy", "anuncio", "hook"].some((term) => lower.includes(term));
    const keywordSignals = ["keyword", "palabra clave", "término", "termino", "búsqueda", "busqueda"].some((term) => lower.includes(term));
    const category = keywordSignals ? "keyword" : creativeSignals ? "creative" : budgetSignals ? "budget" : "ai_campaign_improvement";
    const actionType = keywordSignals ? "review_keywords_or_search_terms" : creativeSignals ? "review_creative_message" : budgetSignals ? "review_budget_or_bidding" : "review_campaign_changes";

    return {
        title: "Revisar mejora IA en " + (campaign.name || "campaña"),
        severity: highSignals ? "high" : "medium",
        category,
        rationale: truncateText(answer, 1200),
        expectedImpact: "Alinear la campaña con el contexto de empresa y mejorar eficiencia antes de ejecutar cambios tácticos.",
        action: {
            type: actionType,
            target: campaign.externalId || campaign._id,
            payload: {
                source: "campaign_ai_modal",
                question,
                campaignId: campaign._id,
                campaignExternalId: campaign.externalId,
                sourceAccountId: campaign.sourceAccountId,
                suggestedReview: truncateText(answer, 700)
            }
        }
    };
}

function listText(values = [], limit = 5) {
    return values.filter(Boolean).slice(0, limit).map((item) => "- " + item).join("\n");
}

function formatImprovementProposal(proposal = {}) {
    if (proposal.error) {
        return [
            "## Recomendación generada",
            "No pudimos parsear la recomendación como JSON estructurado, pero Claude devolvió esta respuesta:",
            "",
            proposal.rawResponse || "Sin respuesta disponible."
        ].join("\n");
    }

    const campaign = proposal.estructuraCampana || {};
    const firstAdGroup = proposal.gruposDeAnuncios?.[0] || {};
    const firstAd = firstAdGroup.anuncios?.[0] || {};
    const keywords = (firstAdGroup.keywords || []).map((keyword) => (keyword.termino || keyword.name || "Keyword") + " (" + (keyword.matchType || "match sin dato") + ") - " + (keyword.razon || "sin razón"));
    const negatives = firstAdGroup.keywordsNegativas || [];
    const headlines = firstAd.titulos || [];
    const descriptions = firstAd.descripciones || [];
    const steps = proposal.proximosPasos || [];
    const warnings = proposal.resumen?.advertencias || [];

    return [
        "## Recomendación generada",
        "",
        "### Diagnóstico",
        proposal.resumen?.diagnostico || "Sin diagnóstico disponible.",
        "",
        "### Estrategia sugerida",
        proposal.resumen?.estrategia || campaign.tipo || "Sin estrategia disponible.",
        "",
        "### Estructura de campaña",
        "- Nombre: " + (campaign.nombre || "Sin nombre sugerido"),
        "- Tipo: " + (campaign.tipo || "Sin tipo sugerido"),
        "- Objetivo: " + (campaign.objetivo || "Sin objetivo sugerido"),
        "- Presupuesto diario sugerido: " + (campaign.presupuestoDiarioSugerido ?? "Sin dato"),
        "- Oferta: " + (campaign.estrategiaDeOferta || "Sin estrategia de oferta"),
        "",
        "### Grupo de anuncios principal",
        "- Nombre: " + (firstAdGroup.nombre || "Sin nombre"),
        "- Foco: " + (firstAdGroup.temaOFocus || "Sin foco"),
        "",
        "### Keywords sugeridas",
        listText(keywords, 8) || "- Sin keywords sugeridas.",
        "",
        "### Keywords negativas",
        listText(negatives, 8) || "- Sin negativas sugeridas.",
        "",
        "### Copies sugeridos",
        "**Títulos**",
        listText(headlines, 10) || "- Sin títulos sugeridos.",
        "",
        "**Descripciones**",
        listText(descriptions, 4) || "- Sin descripciones sugeridas.",
        "",
        "### Tracking y UTMs",
        proposal.tracking?.parametrosUTM || proposal.tracking?.notasTracking || "Sin recomendación de tracking.",
        "",
        warnings.length ? "### Advertencias" : "",
        warnings.length ? listText(warnings, 6) : "",
        "",
        "### Próximos pasos",
        listText(steps, 4) || "- Revisar y aprobar la recomendación antes de publicar cambios."
    ].filter((part) => part !== "").join("\n\n");
}

function buildStructuredImprovementRecommendation({ campaign, proposal, answer, question }) {
    const hasError = Boolean(proposal?.error);
    const campaignStructure = proposal?.estructuraCampana || {};
    const firstAdGroup = proposal?.gruposDeAnuncios?.[0] || {};

    const platformLabel = campaign.platform || campaignStructure.tipo || "campaña";

    return {
        title: hasError
            ? "Revisar recomendación IA para " + (campaign.name || "campaña")
            : "Implementar propuesta " + (campaignStructure.tipo || platformLabel) + " para " + (campaign.name || "campaña"),
        severity: hasError ? "medium" : "high",
        category: "structured_campaign_improvement",
        rationale: truncateText(proposal?.resumen?.diagnostico || answer, 1200),
        expectedImpact: proposal?.resumen?.estrategia || "Mejorar estructura, intención de búsqueda, copies y medición antes de ejecutar cambios tácticos.",
        action: {
            type: "review_structured_campaign_improvement",
            target: campaign.externalId || campaign._id,
            payload: {
                source: "campaign_ai_recommendation_button",
                question,
                campaignId: campaign._id,
                campaignExternalId: campaign.externalId,
                sourceAccountId: campaign.sourceAccountId,
                suggestedCampaign: campaignStructure,
                mainAdGroup: firstAdGroup,
                fullProposal: proposal
            }
        }
    };
}

function normalizeHistory(history = []) {
    return history
        .filter((item) => ["user", "assistant"].includes(item.role))
        .slice(-6)
        .map((item) => ({
            role: item.role,
            content: String(item.content || "").slice(0, 1500)
        }));
}


router.get("/campaigns/:campaignId/analyses", async (req, res) => {
    try {
        const analyses = await req.app.locals.store.getCampaignAiAnalyses(req.params.campaignId, req.user);
        res.json({ analyses });
    } catch (error) {
        res.status(error.status || 500).json({ message: error.message || "No pudimos cargar los análisis IA." });
    }
});

router.post("/campaigns/:campaignId/analyze", requirePermission("ai:analyze"), async (req, res) => {
    try {
        const question = String(req.body?.message || "").trim();
        const history = Array.isArray(req.body?.history) ? req.body.history : [];
        const since = req.body?.since;
        const until = req.body?.until;

        if (!question) {
            return res.status(400).json({ message: "La pregunta es obligatoria." });
        }

        const store = req.app.locals.store;
        const campaign = await store.getCampaignById(req.params.campaignId, req.user);
        if (!campaign) return res.status(404).json({ message: "Campaña no encontrada." });

        const recommendations = await store.getRecommendations({
            accountIds: campaign.sourceAccountId ? [campaign.sourceAccountId] : [],
            since,
            until,
            user: req.user
        });

        const companyContext = await buildCompanyContextFromSelection(store, {
            user: req.user,
            accountIds: campaign.sourceAccountId ? [campaign.sourceAccountId] : [],
            companyContext: req.body?.companyContext || {}
        });

        const prompt = [
            question,
            "",
            "Responde SOLO sobre esta campaña: " + campaign.name + ".",
            "Entrega el análisis en secciones claras y accionables.",
            "No generes una recomendación implementable completa todavía; esa se creará cuando el usuario presione el botón Generar recomendación."
        ].join("\n");

        const answer = await askClaudeCampaignAdvisor({
            message: prompt,
            history: normalizeHistory(history),
            campaigns: [campaign],
            recommendations,
            companyContext
        });

        const saved = await store.createCampaignAiAnalysis({
            campaign,
            question,
            answer,
            recommendation: null,
            companyContext
        }, req.user);

        clearDashboardCache();

        res.status(201).json({
            answer,
            analysis: saved.analysis,
            recommendation: null
        });
    } catch (error) {
        console.error("[CAMPAIGN_AI_ANALYSIS_ERROR]", error);
        res.status(error.status || 500).json({ message: error.message || "No pudimos analizar la campaña con IA." });
    }
});

router.post("/campaigns/:campaignId/recommendation", requirePermission("ai:analyze"), async (req, res) => {
    try {
        const store = req.app.locals.store;
        const campaign = await store.getCampaignById(req.params.campaignId, req.user);
        if (!campaign) return res.status(404).json({ message: "Campaña no encontrada." });

        const companyContext = await buildCompanyContextFromSelection(store, {
            user: req.user,
            accountIds: campaign.sourceAccountId ? [campaign.sourceAccountId] : [],
            companyContext: req.body?.companyContext || {}
        });

        const focus = req.body?.focus || "full";
        const proposal = await suggestCampaignImprovements({ campaign, companyContext, focus });
        const answer = formatImprovementProposal(proposal);
        const question = "Generar recomendación implementable para esta campaña";
        const recommendation = buildStructuredImprovementRecommendation({ campaign, proposal, answer, question });

        const saved = await store.createCampaignAiAnalysis({
            campaign,
            question,
            answer,
            recommendation,
            companyContext
        }, req.user);

        clearDashboardCache();

        res.status(201).json({
            answer,
            proposal,
            analysis: saved.analysis,
            recommendation: saved.recommendation
        });
    } catch (error) {
        console.error("[CAMPAIGN_AI_RECOMMENDATION_ERROR]", error);
        res.status(error.status || 500).json({ message: error.message || "No pudimos generar la recomendación de campaña con IA." });
    }
});

router.post("/campaign-advisor", requirePermission("ai:analyze"), async (req, res) => {
    try {
        console.log("🔥 CLAUDE ROUTE HIT");

        const {
            message,
            history = [],
            accountIds = [],
            appIds = [],
            since,
            until,
            companyContext = {}
        } = req.body;

        if (!message?.trim()) {
            return res.status(400).json({ message: "La pregunta es obligatoria." });
        }

        const store = req.app.locals.store;

        const campaigns = await store.getCampaigns({
            accountIds,
            appIds,
            since,
            until,
            user: req.user
        });

        const recommendations = await store.getRecommendations({
            accountIds,
            appIds,
            since,
            until,
            user: req.user
        });

        const resolvedCompanyContext = await buildCompanyContextFromSelection(store, {
            user: req.user,
            accountIds,
            companyContext
        });

        console.log("[CLAUDE_COMPANY_CONTEXT]", {
            empresa: resolvedCompanyContext.nombre,
            industria: resolvedCompanyContext.industria,
            empresas: resolvedCompanyContext.empresasSeleccionadas?.length || 0,
            cuentas: resolvedCompanyContext.cuentasSeleccionadas?.length || 0,
            tieneDescripcion: Boolean(resolvedCompanyContext.descripcion || resolvedCompanyContext.notas)
        });

        const answer = await askClaudeCampaignAdvisor({
            message,
            history: normalizeHistory(history),
            campaigns,
            recommendations,
            companyContext: resolvedCompanyContext
        });

        return res.json({ answer });
    } catch (error) {
        console.error("[CLAUDE_FIREBASE_ADVISOR_ERROR]", error);

        return res.status(500).json({
            message: error.message || "No pudimos consultar a Claude."
        });
    }
});

export default router;