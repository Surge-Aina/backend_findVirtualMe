const auth = require("../../shared/middleware/auth");
const siteExportController = require("./siteExport.controller");

/**
 * Registers GET /api/portfolios/:id/export (wired from src/index.js).
 */
function mountSiteExport(app) {
  app.get("/api/portfolios/:id/export", auth, siteExportController.exportSiteZip);
}

module.exports = {
  mountSiteExport,
};