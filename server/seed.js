import { Campaign } from "./models/Campaign.js";
import { generateRecommendations } from "./services/agentEngine.js";

export const demoCampaigns = [
  {
    externalId: "meta-001",
    platform: "Meta Ads",
    name: "Leads - Modelos SUV Q2",
    objective: "Lead generation",
    funnelStage: "lead",
    model: "SUV",
    budget: 8500,
    owner: "Agencia Performance",
    metrics: { date: "2026-04-29", spend: 3420, impressions: 92000, clicks: 2860, leads: 31, revenue: 0, cpl: 110, ctr: 0.031, conversionRate: 0.0108 },
    history: [
      { date: "2026-04-23", spend: 410, impressions: 13000, clicks: 412, leads: 6, revenue: 0, cpl: 68, ctr: 0.032, conversionRate: 0.0145 },
      { date: "2026-04-24", spend: 480, impressions: 14600, clicks: 445, leads: 5, revenue: 0, cpl: 96, ctr: 0.03, conversionRate: 0.0112 },
      { date: "2026-04-25", spend: 520, impressions: 15300, clicks: 468, leads: 4, revenue: 0, cpl: 130, ctr: 0.031, conversionRate: 0.0085 },
      { date: "2026-04-26", spend: 530, impressions: 15100, clicks: 462, leads: 4, revenue: 0, cpl: 133, ctr: 0.031, conversionRate: 0.0087 },
      { date: "2026-04-27", spend: 570, impressions: 16200, clicks: 502, leads: 5, revenue: 0, cpl: 114, ctr: 0.031, conversionRate: 0.01 },
      { date: "2026-04-28", spend: 470, impressions: 12500, clicks: 386, leads: 4, revenue: 0, cpl: 118, ctr: 0.031, conversionRate: 0.0103 },
      { date: "2026-04-29", spend: 440, impressions: 15300, clicks: 185, leads: 3, revenue: 0, cpl: 147, ctr: 0.012, conversionRate: 0.0162 }
    ],
    entities: [
      { type: "audience", name: "Lookalike compradores 1%", spend: 1120, leads: 21, cpl: 53, conversionRate: 0.027, qualityScore: 82, status: "active" },
      { type: "ad", name: "Video test drive nocturno", spend: 760, leads: 3, cpl: 253, conversionRate: 0.006, qualityScore: 38, status: "active" },
      { type: "audience", name: "Intereses aventura amplia", spend: 540, leads: 2, cpl: 270, conversionRate: 0.004, qualityScore: 32, status: "active" }
    ]
  },
  {
    externalId: "google-001",
    platform: "Google Ads",
    name: "Search - Financiamiento autos nuevos",
    objective: "Qualified leads",
    funnelStage: "lead",
    model: "Financiamiento",
    budget: 6200,
    owner: "Equipo Interno",
    metrics: { date: "2026-04-29", spend: 2610, impressions: 38000, clicks: 3120, leads: 52, revenue: 0, cpl: 50, ctr: 0.082, conversionRate: 0.0167 },
    history: [
      { date: "2026-04-23", spend: 320, impressions: 4800, clicks: 411, leads: 9, revenue: 0, cpl: 36, ctr: 0.086, conversionRate: 0.0219 },
      { date: "2026-04-24", spend: 355, impressions: 5100, clicks: 440, leads: 10, revenue: 0, cpl: 36, ctr: 0.086, conversionRate: 0.0227 },
      { date: "2026-04-25", spend: 410, impressions: 5900, clicks: 486, leads: 8, revenue: 0, cpl: 51, ctr: 0.082, conversionRate: 0.0165 },
      { date: "2026-04-26", spend: 405, impressions: 6100, clicks: 502, leads: 8, revenue: 0, cpl: 51, ctr: 0.082, conversionRate: 0.0159 },
      { date: "2026-04-27", spend: 390, impressions: 5600, clicks: 468, leads: 7, revenue: 0, cpl: 56, ctr: 0.084, conversionRate: 0.015 },
      { date: "2026-04-28", spend: 365, impressions: 5200, clicks: 430, leads: 6, revenue: 0, cpl: 61, ctr: 0.083, conversionRate: 0.014 },
      { date: "2026-04-29", spend: 365, impressions: 5300, clicks: 383, leads: 4, revenue: 0, cpl: 91, ctr: 0.072, conversionRate: 0.0104 }
    ],
    entities: [
      { type: "keyword", name: "credito automotriz nuevo", spend: 940, leads: 24, cpl: 39, conversionRate: 0.024, qualityScore: 88, status: "active" },
      { type: "search_term", name: "autos baratos sin pie usados", spend: 430, leads: 1, cpl: 430, conversionRate: 0.003, qualityScore: 21, status: "active" },
      { type: "keyword", name: "simulador credito auto", spend: 610, leads: 15, cpl: 41, conversionRate: 0.021, qualityScore: 74, status: "active" }
    ]
  },
  {
    externalId: "meta-002",
    platform: "Meta Ads",
    name: "Remarketing - Cotizadores 30 dias",
    objective: "Sales assisted leads",
    funnelStage: "sale",
    model: "Hatchback",
    budget: 4100,
    owner: "Agencia Performance",
    metrics: { date: "2026-04-29", spend: 1880, impressions: 44000, clicks: 2060, leads: 22, revenue: 12800, cpl: 85, ctr: 0.047, conversionRate: 0.0107 },
    history: [
      { date: "2026-04-23", spend: 240, impressions: 6100, clicks: 310, leads: 4, revenue: 2300, cpl: 60, ctr: 0.051, conversionRate: 0.0129 },
      { date: "2026-04-24", spend: 255, impressions: 6200, clicks: 305, leads: 3, revenue: 1800, cpl: 85, ctr: 0.049, conversionRate: 0.0098 },
      { date: "2026-04-25", spend: 270, impressions: 6400, clicks: 302, leads: 3, revenue: 2100, cpl: 90, ctr: 0.047, conversionRate: 0.0099 },
      { date: "2026-04-26", spend: 275, impressions: 6500, clicks: 308, leads: 3, revenue: 1700, cpl: 92, ctr: 0.047, conversionRate: 0.0097 },
      { date: "2026-04-27", spend: 280, impressions: 6600, clicks: 315, leads: 4, revenue: 2600, cpl: 70, ctr: 0.048, conversionRate: 0.0127 },
      { date: "2026-04-28", spend: 275, impressions: 6400, clicks: 310, leads: 3, revenue: 1300, cpl: 92, ctr: 0.048, conversionRate: 0.0097 },
      { date: "2026-04-29", spend: 285, impressions: 5800, clicks: 310, leads: 2, revenue: 1000, cpl: 143, ctr: 0.053, conversionRate: 0.0065 }
    ],
    entities: [
      { type: "ad", name: "Carrusel beneficios garantia", spend: 520, leads: 8, cpl: 65, conversionRate: 0.016, qualityScore: 79, status: "active" },
      { type: "ad", name: "Imagen precio desde", spend: 380, leads: 2, cpl: 190, conversionRate: 0.007, qualityScore: 44, status: "active" }
    ]
  }
];

export async function seedDemoData() {
  const count = await Campaign.countDocuments();
  if (count > 0) return;

  const campaigns = await Campaign.insertMany(demoCampaigns);
  await generateRecommendations(campaigns);
}
