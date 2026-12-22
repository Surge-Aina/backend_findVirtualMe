const express = require("express");
const openapi = require("./openapi.json");
const { authenticateApiKey, requireScope } = require("./publicApi.auth");
const { publicApiRateLimit } = require("./rateLimit");
const controller = require("./publicApi.controller");
const components = require("./components.controller");
const webhooks = require("./webhooks.controller");
const siteTools = require("./siteTools.controller");
const { sendError } = require("./errors");

const router = express.Router();

router.get("/openapi.json", (_req, res) => {
  res.set("Cache-Control", "public, max-age=300");
  res.json(openapi);
});

router.use(authenticateApiKey);
router.use(publicApiRateLimit);

router.get("/me", controller.me);
router.get("/sites", requireScope("sites:read"), controller.listSites);
router.get("/sites/:id", requireScope("sites:read"), controller.getSite);
router.post("/sites", requireScope("sites:write"), siteTools.createSite);
router.get("/sites/:id/content", requireScope("sites:read"), siteTools.getSiteContent);
router.patch("/sites/:id/content", requireScope("sites:write"), siteTools.updateSiteContent);
router.patch("/sites/:id/settings", requireScope("sites:write"), siteTools.updateSiteSettings);
router.post("/sites/:id/submit-for-publish", requireScope("sites:write"), siteTools.submitForPublish);
router.post("/sites/:id/publish", requireScope("sites:write"), siteTools.publishSite);
router.get("/sites/:id/versions", requireScope("sites:read"), siteTools.listSiteVersions);
router.get("/sites/:id/versions/:versionNumber", requireScope("sites:read"), siteTools.getSiteVersion);
router.get("/sites/:id/versions/:versionNumber/diff", requireScope("sites:read"), siteTools.diffSiteVersions);
router.get("/sites/:id/components", requireScope("sites:read"), components.listComponents);
router.post("/sites/:id/components", requireScope("sites:write"), components.addComponent);
router.patch("/sites/:id/components/:sectionId", requireScope("sites:write"), components.updateComponent);
router.delete("/sites/:id/components/:sectionId", requireScope("sites:write"), components.removeComponent);
router.post("/sites/:id/components/reorder", requireScope("sites:write"), components.reorderComponents);
router.get("/business-profile", requireScope("profile:read"), controller.businessProfile);
router.get("/leads/:leadId", requireScope("leads:read"), controller.getLead);
router.delete("/installation", controller.uninstall);
router.post("/webhooks", requireScope("webhooks:write"), webhooks.create);
router.get("/webhooks", requireScope("webhooks:write"), webhooks.list);
router.post("/webhooks/:id/rotate", requireScope("webhooks:write"), webhooks.rotate);
router.post("/webhooks/:id/test", requireScope("webhooks:write"), webhooks.test);
router.get("/webhooks/:id/deliveries", requireScope("webhooks:write"), webhooks.deliveries);
router.delete("/webhooks/:id", requireScope("webhooks:write"), webhooks.remove);

router.use((_req, res) => {
  sendError(res, 404, "not_found", "Unknown public API route");
});

module.exports = router;
