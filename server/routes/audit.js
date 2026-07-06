import { Router } from "express";
import { AuditLog } from "../models/AuditLog.js";

export const auditRouter = Router();

auditRouter.get("/", async (req, res) => {
  const filters = {
    event: req.query.event,
    actor: req.query.actor,
    search: req.query.search,
    limit: req.query.limit
  };

  if (req.app.locals.store) {
    return res.json(await req.app.locals.store.getAudit({ ...filters, user: req.user }));
  }

  const query = filters.event && filters.event !== "all" ? { event: filters.event } : {};
  const logs = await AuditLog.find(query).populate("recommendation").sort({ createdAt: -1 }).limit(Number(filters.limit) || 100);
  res.json(logs);
});
