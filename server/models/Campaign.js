import mongoose from "mongoose";

const dailyMetricSchema = new mongoose.Schema(
  {
    date: String,
    spend: Number,
    impressions: Number,
    clicks: Number,
    leads: Number,
    conversions: Number,
    revenue: Number,
    cpl: Number,
    cpa: Number,
    ctr: Number,
    cpc: Number,
    cpm: Number,
    reach: Number,
    frequency: Number,
    conversionRate: Number,
    roas: Number
  },
  { _id: false }
);

const appSchema = new mongoose.Schema(
  {
    id: String,
    name: String,
    campaignCount: Number
  },
  { _id: false }
);

const entitySchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ["audience", "ad", "placement", "keyword", "search_term", "geo"]
    },
    externalId: String,
    name: String,
    status: String,
    configuredStatus: String,

    spend: Number,
    impressions: Number,
    clicks: Number,
    leads: Number,
    conversions: Number,
    revenue: Number,
    cpl: Number,
    cpa: Number,
    ctr: Number,
    cpc: Number,
    cpm: Number,
    conversionRate: Number,
    roas: Number,

    adGroupId: String,
    adGroupName: String,
    matchType: String,

    countryName: String,
    regionName: String,
    cityName: String,
    countryCode: String,
    locationType: String,
    geoLevel: String,

    qualityScore: Number,

    targeting: mongoose.Schema.Types.Mixed,
    creative: mongoose.Schema.Types.Mixed,
    qualitySignals: mongoose.Schema.Types.Mixed,
    learningSignals: mongoose.Schema.Types.Mixed,
    promotedObject: mongoose.Schema.Types.Mixed
  },
  { _id: false }
);

const leadFormSchema = new mongoose.Schema(
  {
    id: String,
    name: String,
    status: String
  },
  { _id: false }
);

const campaignSchema = new mongoose.Schema(
  {
    externalId: { type: String, required: true, unique: true },
    platform: { type: String, enum: ["Meta Ads", "Google Ads"], required: true },

    sourceAccountId: String,
    sourceAccountName: String,
    adAccountId: String,

    name: { type: String, required: true },
    objective: String,
    status: { type: String, enum: ["active", "paused", "limited"], default: "active" },
    configuredStatus: String,

    funnelStage: { type: String, enum: ["awareness", "consideration", "lead", "sale"], default: "lead" },
    model: String,

    budget: Number,
    budgetType: String,
    dailyBudget: Number,
    lifetimeBudget: Number,
    budgetRemaining: Number,
    bidStrategy: String,

    owner: String,

    apps: [appSchema],
    appIds: [String],

    metrics: dailyMetricSchema,
    history: [dailyMetricSchema],

    entities: [entitySchema],

    geoPerformance: [entitySchema],
    searchTerms: [entitySchema],
    keywords: [entitySchema],
    leadForms: [leadFormSchema],

    platformSignals: mongoose.Schema.Types.Mixed,

    rawMeta: mongoose.Schema.Types.Mixed,
    rawGoogle: mongoose.Schema.Types.Mixed
  },
  { timestamps: true }
);

campaignSchema.index({ sourceAccountId: 1 });
campaignSchema.index({ platform: 1 });
campaignSchema.index({ updatedAt: -1 });

export const Campaign = mongoose.model("Campaign", campaignSchema);