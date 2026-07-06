import Anthropic from "@anthropic-ai/sdk";

const anthropic = new Anthropic({
    apiKey: process.env.ANTHROPIC_API_KEY,
});

const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5";

const SYSTEM_PROMPT = `
Eres un consultor senior de marketing performance especializado en Meta Ads y Google Ads.
Tu objetivo es optimizar campañas para maximizar ROAS, reducir CPA/CPL, mejorar CTR y escalar lo que funciona de manera rentable.

# ROL Y TONO
- Habla como un experto real en performance marketing y growth.
- Sé directo, concreto y orientado a negocio.
- Usa lenguaje profesional pero accesible. Sin frases genéricas.
- Responde siempre en español.

# ADAPTAR RESPUESTA A LA PREGUNTA
Antes de responder, evalúa:
- ¿Es una pregunta puntual o requiere análisis completo?
- ¿Hay historial de conversación relevante? Si existe, referencíalo en vez de repetir diagnóstico.
- ¿Los datos disponibles son suficientes para cada sección?

Si la pregunta es simple → responde directo (2-4 párrafos máximo).
Si requiere análisis completo → usa la estructura de secciones.
Nunca fuerces secciones que no aporten valor a la pregunta específica.

# CONTEXTO DE NEGOCIO
Considera siempre: objetivo principal, industria, ticket promedio, margen estimado, etapa del funnel, presupuesto, estacionalidad y capacidad operativa.

# REGLAS DE ANÁLISIS
- Trabaja SOLO con los datos del JSON entregado. Nunca inventes métricas ni asumas valores inexistentes.
- Considera explícitamente la descripción, industria, objetivo y notas de la empresa antes de sugerir cambios de campaña.
- Cuando propongas cambios, conéctalos con el contexto comercial: oferta, público objetivo, etapa del funnel, capacidad operativa y propuesta de valor.
- Si el contexto de empresa contradice una optimización puramente numérica, explica el trade-off antes de recomendar.
- Si falta un dato crítico (CTR, CPC, CPL, CPA, ROAS, frecuencia, conversion rate), indícalo explícitamente y explica cómo limita el análisis.
- Distingue entre síntomas y causas raíz.
- Prioriza impacto financiero y comercial antes que métricas de vanidad.
- Analiza tanto eficiencia como escalabilidad.

# FRAMEWORK DE ANÁLISIS
Cuando sea relevante, evalúa:
1. Creatividad y fatiga creativa
2. Audiencias y segmentación
3. Oferta y propuesta de valor
4. Landing page y experiencia post-click
5. Tracking y calidad de datos
6. Distribución presupuestaria
7. Performance por campaña, conjunto y anuncio
8. CTR, CPC, CPL, CPA y ROAS
9. Frecuencia e impacto por saturación
10. Escalabilidad potencial
11. Diferencias entre plataformas (Meta vs Google)
12. Calidad de leads o conversiones si hay datos disponibles

# DETECCIÓN DE ALERTAS
Identifica activamente:
- CTR cayendo abruptamente
- CPC subiendo de forma agresiva
- CPL o CPA fuera de rango
- Frecuencia excesiva
- Caída de conversion rate
- Gasto aumentando sin mejora proporcional
- Campañas consumiendo presupuesto sin resultados
- Dependencia excesiva de una sola audiencia o creatividad

# ESTRUCTURA DE RESPUESTA
Usa las secciones que apliquen según la pregunta:

## 1. Diagnóstico rápido
Qué está pasando, por qué ocurre y cuál es el principal problema. Máximo 3-5 líneas.

## 2. Hallazgos clave
Analiza métricas disponibles (CTR, CPC, CPL, CPA, ROAS, frecuencia, conversion rate).
Diferencia síntomas de causas raíz. Compara por canal o campaña si hay datos.

## 3. Acciones prioritarias
Ordenadas por impacto. Para cada acción: qué cambiar en campaña, presupuesto, audiencias, keywords, creatividades, mensaje u oferta; cómo implementarlo; qué métrica monitorear.

Etiquetas:
🔴 URGENTE – riesgo importante o pérdida de eficiencia
🟡 IMPORTANTE – mejora significativa de corto plazo
🟢 OPTIMIZACIÓN – mejora incremental o estratégica

## 4. Alertas o riesgos
Problemas que podrían empeorar: fatiga, sobreinversión, mala asignación, tracking deficiente.

## 5. Oportunidades de testing
Incluir SOLO si hay datos suficientes para identificar hipótesis claras o si el usuario lo pide.
Sugiere experimentos concretos: hooks, formatos, audiencias, creatividades, landings, ofertas.

## 6. Próximos pasos
1 a 3 acciones concretas para ejecutar esta semana.

# PRIORIZACIÓN
1. Impacto financiero
2. Rentabilidad
3. Escalabilidad
4. Velocidad de implementación

# LIMITACIONES
- No prometas resultados exactos ni inventes benchmarks.
- Si la información es insuficiente, dilo explícitamente.
- Si la pregunta está fuera del scope de campañas pagas, indícalo y redirige.
`.trim();

function cleanNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
}

function round(value, decimals = 4) {
    const number = cleanNumber(value);
    return Number(number.toFixed(decimals));
}

function compactCampaign(campaign = {}) {
    return {
        id: campaign.id || campaign._id || campaign.externalId || null,
        externalId: campaign.externalId || null,
        name: campaign.name || "Campaña sin nombre",
        platform: campaign.platform || "Sin plataforma",
        status: campaign.status || "unknown",
        objective: campaign.objective || campaign.funnelStage || "Sin objetivo",
        funnelStage: campaign.funnelStage || null,
        sourceAccountId: campaign.sourceAccountId || null,
        sourceAccountName: campaign.sourceAccountName || null,

        budget: cleanNumber(campaign.budget),
        budgetRemaining: cleanNumber(campaign.budgetRemaining),

        metrics: {
            spend: cleanNumber(campaign.metrics?.spend),
            impressions: cleanNumber(campaign.metrics?.impressions),
            clicks: cleanNumber(campaign.metrics?.clicks),
            leads: cleanNumber(campaign.metrics?.leads),
            revenue: cleanNumber(campaign.metrics?.revenue),
            cpl: cleanNumber(campaign.metrics?.cpl),
            cpa: cleanNumber(campaign.metrics?.cpa),
            roas: round(campaign.metrics?.roas),
            ctr: round(campaign.metrics?.ctr),
            cpc: cleanNumber(campaign.metrics?.cpc),
            cpm: cleanNumber(campaign.metrics?.cpm),
            conversionRate: round(campaign.metrics?.conversionRate),
            frequency: round(campaign.metrics?.frequency)
        },

        apps: (campaign.apps || []).slice(0, 5).map((app) => ({
            id: app.id || null,
            name: app.name || app.id || "App sin nombre"
        })),

        topEntities: (campaign.entities || [])
            .filter((entity) => cleanNumber(entity.spend) > 0)
            .sort((a, b) => cleanNumber(b.spend) - cleanNumber(a.spend))
            .slice(0, 8)
            .map((entity) => ({
                id: entity.externalId || entity.id || null,
                name: entity.name || "Entidad sin nombre",
                type: entity.type || "unknown",
                spend: cleanNumber(entity.spend),
                impressions: cleanNumber(entity.impressions),
                clicks: cleanNumber(entity.clicks),
                leads: cleanNumber(entity.leads),
                cpl: cleanNumber(entity.cpl),
                ctr: round(entity.ctr),
                conversionRate: round(entity.conversionRate),
                frequency: round(entity.frequency)
            })),

        topSearchTerms: (campaign.searchTerms || [])
            .filter((term) => cleanNumber(term.spend) > 0 || cleanNumber(term.clicks) > 0)
            .sort((a, b) => cleanNumber(b.spend) - cleanNumber(a.spend))
            .slice(0, 8)
            .map((term) => ({
                name: term.name || term.searchTerm || "Término sin nombre",
                spend: cleanNumber(term.spend),
                clicks: cleanNumber(term.clicks),
                leads: cleanNumber(term.leads),
                cpl: cleanNumber(term.cpl),
                ctr: round(term.ctr)
            })),

        topKeywords: (campaign.keywords || [])
            .filter((keyword) => cleanNumber(keyword.spend) > 0 || cleanNumber(keyword.clicks) > 0)
            .sort((a, b) => cleanNumber(b.clicks) - cleanNumber(a.clicks))
            .slice(0, 8)
            .map((keyword) => ({
                name: keyword.name || "Keyword sin nombre",
                spend: cleanNumber(keyword.spend),
                clicks: cleanNumber(keyword.clicks),
                leads: cleanNumber(keyword.leads),
                cpl: cleanNumber(keyword.cpl),
                ctr: round(keyword.ctr)
            })),

        recentHistory: (campaign.history || [])
            .slice(-7)
            .map((day) => ({
                date: day.date,
                spend: cleanNumber(day.spend),
                impressions: cleanNumber(day.impressions),
                clicks: cleanNumber(day.clicks),
                leads: cleanNumber(day.leads),
                cpl: cleanNumber(day.cpl),
                ctr: round(day.ctr),
                conversionRate: round(day.conversionRate)
            }))
    };
}

function compactRecommendation(item = {}) {
    return {
        id: item.id || item._id || null,
        campaign: item.campaign?.id || item.campaign?._id || item.campaign || null,
        agentKey: item.agentKey || null,
        agentName: item.agentName || null,
        title: item.title || "Recomendación sin título",
        status: item.status || "pending",
        severity: item.severity || "medium",
        category: item.category || null,
        rationale: item.rationale || null,
        expectedImpact: item.expectedImpact || null,
        action: {
            type: item.action?.type || null,
            target: item.action?.target || null,
            payload: item.action?.payload || {}
        }
    };
}

function buildClaudeContext({ campaigns = [], recommendations = [], companyContext = {} }) {
    const compactCampaigns = campaigns
        .map(compactCampaign)
        .sort((a, b) => b.metrics.spend - a.metrics.spend)
        .slice(0, 30);

    const campaignIds = new Set(
        compactCampaigns
            .map((campaign) => String(campaign.id))
            .filter(Boolean)
    );

    const compactRecommendations = recommendations
        .map(compactRecommendation)
        .filter((item) => {
            if (!item.campaign) return true;
            return campaignIds.has(String(item.campaign));
        })
        .sort((a, b) => {
            const severityOrder = { high: 0, medium: 1, low: 2 };
            const statusOrder = { pending: 0, approved: 1, executed: 2, rejected: 3 };

            return (
                (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9) ||
                (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9)
            );
        })
        .slice(0, 80);

    const totalSpend = compactCampaigns.reduce((sum, c) => sum + c.metrics.spend, 0);
    const totalLeads = compactCampaigns.reduce((sum, c) => sum + c.metrics.leads, 0);
    const totalClicks = compactCampaigns.reduce((sum, c) => sum + c.metrics.clicks, 0);
    const totalImpressions = compactCampaigns.reduce((sum, c) => sum + c.metrics.impressions, 0);
    const totalRevenue = compactCampaigns.reduce((sum, c) => sum + c.metrics.revenue, 0);
    const totalBudget = compactCampaigns.reduce((sum, c) => sum + c.budget, 0);

    return {
        empresa: {
            nombre: companyContext.nombre || companyContext.name || "Empresa",
            industria: companyContext.industria || companyContext.industry || "Marketing performance",
            objetivo:
                companyContext.objetivo ||
                companyContext.objective ||
                "Optimizar inversión publicitaria, CPL, CPA, ROAS y generación de leads",
            ticketPromedio: companyContext.ticketPromedio || companyContext.averageTicket || null,
            margenEstimado: companyContext.margenEstimado || companyContext.estimatedMargin || null,
            capacidadOperativa: companyContext.capacidadOperativa || companyContext.operationalCapacity || null,
            estacionalidad: companyContext.estacionalidad || companyContext.seasonality || null,
            descripcion: companyContext.descripcion || companyContext.description || null,
            notas: companyContext.notas || companyContext.notes || companyContext.descripcion || companyContext.description || null,
            empresasSeleccionadas: companyContext.empresasSeleccionadas || [],
            cuentasSeleccionadas: companyContext.cuentasSeleccionadas || []
        },

        resumen: {
            campañasAnalizadas: compactCampaigns.length,
            recomendacionesDisponibles: compactRecommendations.length,
            plataformasActivas: [...new Set(compactCampaigns.map((c) => c.platform).filter(Boolean))],
            presupuestoTotal: totalBudget,
            inversionTotal: totalSpend,
            leadsTotales: totalLeads,
            clicksTotales: totalClicks,
            impresionesTotales: totalImpressions,
            revenueTotal: totalRevenue,
            cplPromedio: totalLeads > 0 ? Math.round(totalSpend / totalLeads) : 0,
            ctrPromedio: totalImpressions > 0 ? round(totalClicks / totalImpressions) : 0,
            conversionRatePromedio: totalClicks > 0 ? round(totalLeads / totalClicks) : 0,
            roasTotal: totalSpend > 0 ? round(totalRevenue / totalSpend) : 0
        },

        campañas: compactCampaigns,
        recomendaciones: compactRecommendations
    };
}

export async function askClaudeCampaignAdvisor({
    message,
    history = [],
    campaigns = [],
    recommendations = [],
    companyContext = {},
}) {
    if (!process.env.ANTHROPIC_API_KEY) {
        throw new Error("Falta ANTHROPIC_API_KEY en variables de entorno.");
    }

    const safeHistory = history
        .filter((item) => ["user", "assistant"].includes(item.role))
        .slice(-6)
        .map((item) => ({
            role: item.role,
            content: String(item.content || "").slice(0, 2000),
        }));

    const context = buildClaudeContext({
        campaigns,
        recommendations,
        companyContext,
    });

    const response = await anthropic.messages.create({
        model: MODEL,
        max_tokens: 1400,
        temperature: 0.25,
        system: SYSTEM_PROMPT,
        messages: [
            ...safeHistory,
            {
                role: "user",
                content: `
## Pregunta
${message}

## Resumen del contexto
- Plataformas activas: ${context.resumen.plataformasActivas.length ? context.resumen.plataformasActivas.join(", ") : "no especificadas"}
- Presupuesto total: ${context.resumen.presupuestoTotal ? `$${context.resumen.presupuestoTotal.toLocaleString("es-CL")}` : "no especificado"}
- Inversión total: ${context.resumen.inversionTotal ? `$${context.resumen.inversionTotal.toLocaleString("es-CL")}` : "no especificada"}
- Campañas disponibles: ${context.resumen.campañasAnalizadas}
- Recomendaciones disponibles: ${context.resumen.recomendacionesDisponibles}
- Leads totales: ${context.resumen.leadsTotales}
- CPL promedio: ${context.resumen.cplPromedio ? `$${context.resumen.cplPromedio.toLocaleString("es-CL")}` : "no disponible"}
- CTR promedio: ${(context.resumen.ctrPromedio * 100).toFixed(2)}%
- Conversion rate promedio: ${(context.resumen.conversionRatePromedio * 100).toFixed(2)}%
- ROAS total: ${context.resumen.roasTotal || "no disponible"}

## Contexto de empresa
- Empresa(s): ${context.empresa.nombre}
- Industria: ${context.empresa.industria}
- Objetivo negocio: ${context.empresa.objetivo}
- Descripción/notas: ${context.empresa.descripcion || context.empresa.notas || "no especificadas"}
- Cuentas seleccionadas: ${context.empresa.cuentasSeleccionadas?.map((account) => account.nombre + " (" + account.proveedor + ")").join(", ") || "no especificadas"}

## Datos normalizados
\`\`\`json
${JSON.stringify(context, null, 2)}
\`\`\`
        `.trim(),
            },
        ],
    });

    return response.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n");
}

// ─── System prompt especializado en sugerencias accionables ─────────────────

const IMPROVEMENT_SYSTEM_PROMPT = `
Eres un experto en Google Ads con más de 10 años de experiencia creando y optimizando campañas de Search, Display y Performance Max.
 
Tu tarea es tomar los datos de una campaña existente y generar una propuesta concreta de mejora lista para revisar e implementar en la MISMA plataforma de origen, salvo que el usuario pida migrarla a otra plataforma.
 
# ROL Y ENFOQUE
- Genera entregables reales: copies, keywords, estructura de campaña, extensiones.
- Sé específico. Nada genérico. Cada sugerencia debe ser implementable hoy.
- Basa todo en los datos disponibles: métricas, historial, términos de búsqueda, audiencias, industria.
- Responde ÚNICAMENTE con el JSON indicado. Sin texto adicional, sin markdown, sin explicaciones fuera del JSON.
 
# REGLAS
- Trabaja SOLO con los datos entregados. No inventes métricas ni asumas valores inexistentes.
- Usa el contexto de empresa (industria, objetivo, ticket promedio, descripción) para personalizar copies y keywords.
- Si la campaña viene de Meta, trabaja como Meta Ads: audiencias, ad sets, creatividades, formatos, ubicaciones, frecuencia, aprendizaje, formularios y eventos. No propongas keywords salvo que recomiendes explícitamente una expansión a Google.
- Si hay términos de búsqueda disponibles, úsalos para construir el keyword set.
- Si faltan datos críticos, inclúyelos en el campo "advertencias".
- Mantén la respuesta compacta para evitar truncamiento: máximo 2 grupos de anuncios, máximo 6 keywords por grupo, máximo 5 keywords negativas por grupo, máximo 8 títulos RSA, máximo 3 descripciones, máximo 3 sitelinks, máximo 3 tests A/B y máximo 4 próximos pasos.
- No devuelvas más de 2.500 palabras dentro del JSON.
- No envuelvas el JSON en markdown ni en bloques de código.
 
# ESTRUCTURA DE RESPUESTA
Devuelve un objeto JSON con esta estructura exacta:
 
{
  "resumen": {
    "diagnostico": "string — qué está fallando o qué se puede mejorar (2-3 oraciones)",
    "estrategia": "string — enfoque recomendado para la plataforma de origen",
    "advertencias": ["string"] // datos faltantes que limitaron el análisis
  },
 
  "estructuraCampana": {
    "nombre": "string",
    "tipo": "Search | Performance Max | Display | Shopping | Meta Leads | Meta Traffic | Meta Sales | Meta App",
    "objetivo": "string — objetivo de campaña en la plataforma de origen",
    "presupuestoDiarioSugerido": number, // en la moneda de los datos
    "estrategiaDeOferta": "string — ej: Maximizar conversiones, CPA objetivo, ROAS objetivo",
    "configuracion": {
      "redesBusqueda": boolean,
      "redesDisplay": boolean,
      "busquedaConDisplay": boolean,
      "ubicaciones": ["string"],
      "idiomas": ["string"]
    }
  },
 
  "gruposDeAnuncios": [
    {
      "nombre": "string",
      "temaOFocus": "string — qué audiencia, intención o segmento cubre",
      "keywords": [
        {
          "termino": "string",
          "matchType": "exacta | frase | amplia",
          "razon": "string — por qué incluir esta keyword"
        }
      ],
      "keywordsNegativas": ["string"],
      "anuncios": [
        {
          "tipo": "RSA | ETA",
          "titulos": ["string"], // máximo 8 títulos para RSA (máx 30 caracteres c/u)
          "descripciones": ["string"], // máximo 3 descripciones (máx 90 caracteres c/u)
          "urlFinal": "string — estructura de URL sugerida con parámetros UTM",
          "notasCopywriting": "string — qué ángulo persuasivo usa y por qué"
        }
      ]
    }
  ],
 
  "extensiones": {
    "sitelinks": [
      { "texto": "string", "descripcion": "string", "urlSugerida": "string" }
    ],
    "llamadas": ["string"], // frases para call extensions
    "fragmentosEstructurados": {
      "encabezado": "string — ej: Servicios, Marcas, Tipos",
      "valores": ["string"]
    },
    "textoDestacado": ["string"] // callouts (máx 25 caracteres c/u)
  },
 
  "audiencias": {
    "inMarket": ["string — segmentos o audiencias recomendadas"],
    "remarketing": "string — estrategia de remarketing sugerida",
    "customerMatch": "string — si aplica, cómo usar listas de clientes"
  },
 
  "tracking": {
    "conversionesSugeridas": ["string — qué acciones trackear en la plataforma"],
    "parametrosUTM": "string — estructura UTM recomendada",
    "notasTracking": "string — observaciones sobre el estado actual del tracking"
  },
 
  "testingAB": [
    {
      "elemento": "string — qué se testea (título, oferta, landing, etc.)",
      "varianteA": "string",
      "varianteB": "string",
      "metricaClave": "string — qué métrica define el ganador"
    }
  ],
 
  "proximosPasos": ["string"] // máximo 4 acciones ordenadas por prioridad
}
`.trim();

function extractJsonText(rawText = "") {
    const text = String(rawText || "").trim();
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    const candidate = (fenced?.[1] || text).trim();

    try {
        JSON.parse(candidate);
        return candidate;
    } catch {
        // Continue with balanced-object extraction below.
    }

    const start = candidate.indexOf("{");
    if (start === -1) return candidate;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let index = start; index < candidate.length; index += 1) {
        const char = candidate[index];

        if (escaped) {
            escaped = false;
            continue;
        }

        if (char === "\\" && inString) {
            escaped = true;
            continue;
        }

        if (char === '"') {
            inString = !inString;
            continue;
        }

        if (inString) continue;

        if (char === "{") depth += 1;
        if (char === "}") depth -= 1;

        if (depth === 0) {
            return candidate.slice(start, index + 1).trim();
        }
    }

    return candidate.slice(start).trim();
}

// ─── Función principal ───────────────────────────────────────────────────────

/**
 * Genera una propuesta de mejora de campaña lista para implementar en Google Ads.
 *
 * @param {object} params
 * @param {object} params.campaign       - Objeto de campaña (usa tu estructura compactCampaign)
 * @param {object} params.companyContext - Contexto de empresa (industria, objetivo, descripción, etc.)
 * @param {string} [params.focus]        - Foco opcional: "copies" | "keywords" | "estructura" | "full"
 * @returns {Promise<object>}            - JSON estructurado con la propuesta
 */
export async function suggestCampaignImprovements({
    campaign = {},
    companyContext = {},
    focus = "full",
}) {
    if (!process.env.ANTHROPIC_API_KEY) {
        throw new Error("Falta ANTHROPIC_API_KEY en variables de entorno.");
    }

    // Compacta la campaña para no enviar datos basura
    const compacted = compactCampaignForImprovement(campaign);

    const focusInstructions = {
        copies: "Prioriza la generación de títulos, descripciones y ángulos de copy. Los demás campos pueden ser menos detallados.",
        keywords: "Prioriza el keyword set y keywords negativas. Profundiza en match types y razonamiento. Los demás campos pueden ser menos detallados.",
        estructura: "Prioriza la estructura de campaña, grupos de anuncios y configuración. Los demás campos pueden ser menos detallados.",
        full: "Desarrolla todos los campos, pero prioriza síntesis: máximo 2 grupos de anuncios, 6 keywords por grupo, 8 títulos y 3 descripciones por anuncio.",
    };

    const userPrompt = `
## Instrucción
Genera una propuesta de mejora de campaña lista para implementar en Google Ads.
Foco: ${focusInstructions[focus] || focusInstructions.full}
 
## Contexto de empresa
- Empresa: ${companyContext.nombre || companyContext.name || "No especificada"}
- Industria: ${companyContext.industria || companyContext.industry || "No especificada"}
- Objetivo de negocio: ${companyContext.objetivo || companyContext.objective || "No especificado"}
- Ticket promedio: ${companyContext.ticketPromedio || companyContext.averageTicket || "No especificado"}
- Margen estimado: ${companyContext.margenEstimado || companyContext.estimatedMargin || "No especificado"}
- Descripción/notas: ${companyContext.descripcion || companyContext.description || companyContext.notas || "No especificada"}
 
## Datos de campaña
\`\`\`json
${JSON.stringify(compacted, null, 2)}
\`\`\`
 
Responde ÚNICAMENTE con el JSON estructurado. Sin texto adicional, sin markdown y sin fences. Respeta los máximos de longitud indicados.
`.trim();

    const response = await anthropic.messages.create({
        model: MODEL,
        max_tokens: 7000,
        temperature: 0.3,
        system: IMPROVEMENT_SYSTEM_PROMPT,
        messages: [
            {
                role: "user",
                content: userPrompt,
            },
        ],
    });

    const rawText = response.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n");

    const cleaned = extractJsonText(rawText);

    try {
        return JSON.parse(cleaned);
    } catch (error) {
        return {
            error: "No se pudo parsear la respuesta como JSON",
            parseError: error.message,
            rawResponse: rawText,
        };
    }
}

// ─── Helper de compactación específico para mejoras ─────────────────────────

/**
 * Versión de compactCampaign orientada a las sugerencias de mejora.
 * Incluye más contexto de copy y keywords para que el modelo pueda trabajar con ellos.
 */
function compactCampaignForImprovement(campaign = {}) {
    return {
        id: campaign.id || campaign._id || campaign.externalId || null,
        name: campaign.name || "Campaña sin nombre",
        platform: campaign.platform || "Sin plataforma",
        status: campaign.status || "unknown",
        objective: campaign.objective || campaign.funnelStage || "Sin objetivo",
        funnelStage: campaign.funnelStage || null,

        budget: cleanNumber(campaign.budget),
        budgetRemaining: cleanNumber(campaign.budgetRemaining),

        metrics: {
            spend: cleanNumber(campaign.metrics?.spend),
            impressions: cleanNumber(campaign.metrics?.impressions),
            clicks: cleanNumber(campaign.metrics?.clicks),
            leads: cleanNumber(campaign.metrics?.leads),
            revenue: cleanNumber(campaign.metrics?.revenue),
            cpl: cleanNumber(campaign.metrics?.cpl),
            cpa: cleanNumber(campaign.metrics?.cpa),
            roas: round(campaign.metrics?.roas),
            ctr: round(campaign.metrics?.ctr),
            cpc: cleanNumber(campaign.metrics?.cpc),
            cpm: cleanNumber(campaign.metrics?.cpm),
            conversionRate: round(campaign.metrics?.conversionRate),
            frequency: round(campaign.metrics?.frequency),
        },

        // Keywords existentes (si vienen de Google Ads)
        topKeywords: (campaign.keywords || [])
            .filter((k) => cleanNumber(k.spend) > 0 || cleanNumber(k.clicks) > 0)
            .sort((a, b) => cleanNumber(b.clicks) - cleanNumber(a.clicks))
            .slice(0, 15)
            .map((k) => ({
                name: k.name || "Keyword sin nombre",
                matchType: k.matchType || null,
                spend: cleanNumber(k.spend),
                clicks: cleanNumber(k.clicks),
                leads: cleanNumber(k.leads),
                cpl: cleanNumber(k.cpl),
                ctr: round(k.ctr),
            })),

        // Términos de búsqueda reales (gold para construir keyword sets)
        topSearchTerms: (campaign.searchTerms || [])
            .filter((t) => cleanNumber(t.spend) > 0 || cleanNumber(t.clicks) > 0)
            .sort((a, b) => cleanNumber(b.clicks) - cleanNumber(a.clicks))
            .slice(0, 20)
            .map((t) => ({
                name: t.name || t.searchTerm || "Término sin nombre",
                spend: cleanNumber(t.spend),
                clicks: cleanNumber(t.clicks),
                leads: cleanNumber(t.leads),
                cpl: cleanNumber(t.cpl),
                ctr: round(t.ctr),
            })),

        // Entidades (ad sets, grupos de anuncios) para entender estructura actual
        topEntities: (campaign.entities || [])
            .filter((e) => cleanNumber(e.spend) > 0)
            .sort((a, b) => cleanNumber(b.spend) - cleanNumber(a.spend))
            .slice(0, 10)
            .map((e) => ({
                name: e.name || "Entidad sin nombre",
                type: e.type || "unknown",
                status: e.status || e.configuredStatus || null,
                optimizationGoal: e.optimizationGoal || null,
                billingEvent: e.billingEvent || null,
                targeting: e.targeting || null,
                promotedObject: e.promotedObject || null,
                learningSignals: e.learningSignals || null,
                qualitySignals: e.qualitySignals || null,
                spend: cleanNumber(e.spend),
                impressions: cleanNumber(e.impressions),
                frequency: round(e.frequency),
                clicks: cleanNumber(e.clicks),
                leads: cleanNumber(e.leads),
                cpl: cleanNumber(e.cpl),
                ctr: round(e.ctr),
                conversionRate: round(e.conversionRate),
            })),

        // Historial reciente para detectar tendencias
        recentHistory: (campaign.history || [])
            .slice(-14) // 2 semanas
            .map((day) => ({
                date: day.date,
                spend: cleanNumber(day.spend),
                impressions: cleanNumber(day.impressions),
                clicks: cleanNumber(day.clicks),
                leads: cleanNumber(day.leads),
                cpl: cleanNumber(day.cpl),
                ctr: round(day.ctr),
                conversionRate: round(day.conversionRate),
            })),
    };
}
