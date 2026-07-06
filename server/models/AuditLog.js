import mongoose from "mongoose";

const auditLogSchema = new mongoose.Schema(
  {
    actor: String,
    event: String,
    platform: String,
    campaignName: String,
    recommendation: { type: mongoose.Schema.Types.ObjectId, ref: "Recommendation" },
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed,
    metadata: mongoose.Schema.Types.Mixed
  },
  { timestamps: true }
);

export const AuditLog = mongoose.model("AuditLog", auditLogSchema);
