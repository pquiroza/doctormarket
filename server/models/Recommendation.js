import mongoose from "mongoose";

const recommendationSchema = new mongoose.Schema(
  {
    campaign: { type: mongoose.Schema.Types.ObjectId, ref: "Campaign", required: true },
    platform: String,
    severity: { type: String, enum: ["low", "medium", "high"], default: "medium" },
    category: { type: String, enum: ["budget", "creative", "audience", "keyword", "bidding", "tracking"] },
    title: String,
    rationale: String,
    action: {
      type: { type: String, enum: ["pause_entity", "reduce_budget", "increase_budget", "flag_review", "add_negative_keyword"] },
      target: String,
      payload: mongoose.Schema.Types.Mixed
    },
    expectedImpact: String,
    status: { type: String, enum: ["pending", "approved", "rejected", "executed"], default: "pending" },
    reviewedBy: String,
    reviewedAt: Date,
    executedAt: Date
  },
  { timestamps: true }
);

export const Recommendation = mongoose.model("Recommendation", recommendationSchema);
