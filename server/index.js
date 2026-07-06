import "dotenv/config";
import express from "express";
import cors from "cors";

import { campaignRouter } from "./routes/campaigns.js";
import { recommendationRouter } from "./routes/recommendations.js";
import { reportRouter } from "./routes/reports.js";
import { auditRouter } from "./routes/audit.js";
import { authRouter } from "./routes/auth.js";
import { profileRouter } from "./routes/profiles.js";
import { companyRouter } from "./routes/companies.js";
import { accountRouter } from "./routes/accounts.js";
import { metaIntegrationRouter } from "./routes/integrations/meta.js";
import { chatRouter } from "./routes/chat.js";
import { dashboardRouter } from "./routes/dashboard.js";
import aiRoutes from "./routes/aiRoutes.js";
import { requireAuth } from "./middleware/authenticate.js";
import { createFirestoreStore } from "./data/firestoreStore.js";


console.log("[ENV_CHECK]", {
  GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT,
  GCLOUD_PROJECT: process.env.GCLOUD_PROJECT,
  FIREBASE_CONFIG: process.env.FIREBASE_CONFIG,
});
const app = express();
const port = process.env.PORT || 4000;

/* ================= CORS ================= */

const allowedOrigins = [
  process.env.CLIENT_ORIGIN,
  "https://doctormarket-b5b3d.web.app",
  "http://localhost:5173",
  "http://127.0.0.1:5173"
].filter(Boolean);

app.use(cors({
  origin: allowedOrigins,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Session-Id",
    "x-session-id"
  ],
  credentials: true
}));

app.options("*", cors({
  origin: allowedOrigins,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Session-Id",
    "x-session-id"
  ],
  credentials: true
}));
app.use(express.json());

/* ================= HEALTH ================= */

app.get("/", (_req, res) => {
  res.json({
    ok: true,
    service: "ads-intelligence-control",
    env: process.env.NODE_ENV || "development"
  });
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "ads-intelligence-control" });
});

/* ================= ROUTES ================= */

// 🔓 públicas
app.use("/api/auth", authRouter);

// 🔥 DASHBOARD (PRIORIDAD: reemplaza múltiples endpoints)
app.use("/api/dashboard", requireAuth, dashboardRouter);

// 🔒 privadas
app.use("/api/integrations/meta", requireAuth, metaIntegrationRouter);
app.use("/api/companies", requireAuth, companyRouter);
app.use("/api/accounts", requireAuth, accountRouter);
app.use("/api/profiles", requireAuth, profileRouter);
app.use("/api/campaigns", requireAuth, campaignRouter);
app.use("/api/recommendations", requireAuth, recommendationRouter);
app.use("/api/reports", requireAuth, reportRouter);
app.use("/api/audit", requireAuth, auditRouter);
app.use("/api/chat", requireAuth, chatRouter);
app.use("/api/ai", requireAuth, aiRoutes);

/* ================= GLOBAL ERROR HANDLER ================= */

app.use((error, req, res, _next) => {
  console.error("[GLOBAL_ERROR]", {
    method: req.method,
    url: req.originalUrl,
    message: error.message,
    code: error.code,
    details: error.details
  });

  res.status(error.status || 500).json({
    message: error.message || "Error interno del servidor",
    code: error.code || "INTERNAL_SERVER_ERROR"
  });
});

/* ================= START ================= */

async function start() {
  try {
    app.locals.mode = "firestore";
    app.locals.store = createFirestoreStore();

    await app.locals.store.seedIfEmpty();

    console.log("[INIT] Firestore ready");
  } catch (error) {
    console.error("[INIT_ERROR] Failed to initialize Firestore", error);
    process.exit(1);
  }

  try {
    app.listen(port, () => {
      console.log(`🚀 API running on http://localhost:${port} (${app.locals.mode})`);
    });
  } catch (error) {
    console.error("[SERVER_ERROR] Failed to start API", error);
    process.exit(1);
  }
}

start();