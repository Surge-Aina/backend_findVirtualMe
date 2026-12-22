const express = require("express");
require("dotenv").config();

const corsMiddleware = require("./shared/middleware/cors.middleware");
const httpErrorHandler = require("./shared/middleware/httpErrorHandler");
const stripeWebhookRoutes = require("./modules/payments/stripe-webhook.routes");
const { mountModules } = require("./modules");
const { mountLegacy } = require("./legacy/routes");

const app = express();

app.use(corsMiddleware);
app.set("trust proxy", true);

// Stripe webhook must run before express.json()
app.use("/api/payments/webhooks", stripeWebhookRoutes);
// Production Stripe endpoints still post to the pre-refactor paths.
app.use("/stripe-webhook", stripeWebhookRoutes);

app.use(express.json({ limit: "1mb" }));

mountModules(app);
const { mountSiteExport } = require("./modules/site-export/mountSiteExport");
mountSiteExport(app);
mountLegacy(app);

app.use(httpErrorHandler);

module.exports = app;
