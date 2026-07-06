import { Router } from "express";
import { requirePermission } from "../lib/roles.js";
import { clearDashboardCache } from "./dashboard.js";

export const companyRouter = Router();

function requireCompanyRead(req, res, next) {
  const permissions = req.user?.permissions || [];
  if (!permissions.includes("profiles:manage") && !permissions.includes("accounts:manage")) {
    return res.status(403).json({ message: "No tienes permisos para ver empresas." });
  }
  next();
}

companyRouter.get("/", requireCompanyRead, async (req, res) => {
  res.json(await req.app.locals.store.getCompanies({ user: req.user }));
});

companyRouter.post("/", requirePermission("profiles:manage"), async (req, res) => {
  try {
    const company = await req.app.locals.store.createCompany(req.body, req.user);
    clearDashboardCache();
    res.status(201).json(company);
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "No pudimos crear la empresa." });
  }
});

companyRouter.put("/:id", requirePermission("profiles:manage"), async (req, res) => {
  try {
    const company = await req.app.locals.store.updateCompany(req.params.id, req.body, req.user);
    if (!company) return res.status(404).json({ message: "Empresa no encontrada." });
    clearDashboardCache();
    return res.json(company);
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "No pudimos actualizar la empresa." });
  }
});

companyRouter.delete("/:id", requirePermission("profiles:manage"), async (req, res) => {
  try {
    const deleted = await req.app.locals.store.deleteCompany(req.params.id, req.user);
    if (!deleted) return res.status(404).json({ message: "Empresa no encontrada." });
    clearDashboardCache();
    res.status(204).end();
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message || "No pudimos eliminar la empresa." });
  }
});
