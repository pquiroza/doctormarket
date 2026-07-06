import mongoose from "mongoose";

const integrationAccountSchema = new mongoose.Schema(
  {
    provider: { type: String, enum: ["Meta Ads", "Google Ads"], required: true },
    name: { type: String, required: true },
    accountId: { type: String, required: true },
    businessId: String,
    currency: String,
    timezone: String,
    status: { type: String, enum: ["active", "paused", "needs_attention"], default: "active" },
    accessToken: { type: String, select: false },
    tokenPreview: String,
    notes: String,
    createdBy: String,
    updatedBy: String
  },
  { timestamps: true }
);

integrationAccountSchema.index({ provider: 1, accountId: 1 }, { unique: true });

export const IntegrationAccount = mongoose.model("IntegrationAccount", integrationAccountSchema);
