const { isValidObjectIdParam } = require("../../shared/validation/objectIdParam");
const { isCodeExportEnabled } = require("../../shared/config/featureCodeExport");
const siteExportService = require("./siteExport.service");
const portfolioService = require("../portfolios/portfolio.service");

exports.exportSiteZip = async (req, res) => {
  try {
    if (!isCodeExportEnabled()) {
      return res.status(404).json({ error: "FEATURE_CODE_EXPORT_DISABLED" });
    }

    if (!isValidObjectIdParam(req.params.id)) {
      return res.status(400).json({ error: "Invalid portfolio id", code: "invalid_id" });
    }

    const ownerId = req.user?._id || req.user?.id;
    const isAdmin = portfolioService.isPortfolioAdmin(req.user);
    const { source } = siteExportService.parseExportQuery(req.query);

    const { zip, filename } = await siteExportService.exportPortfolioZip({
      portfolioId: req.params.id,
      ownerId,
      isAdmin,
      user: req.user,
      source,
    });

    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("Cache-Control", "no-store");
    return res.status(200).send(zip);
  } catch (err) {
    if (err?.code === "FEATURE_CODE_EXPORT_DISABLED") {
      return res.status(404).json({ error: "FEATURE_CODE_EXPORT_DISABLED" });
    }
    if (err instanceof siteExportService.SiteExportError) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    console.error("siteExport.exportSiteZip error", err?.message || err);
    return res.status(500).json({ error: "Failed to export site" });
  }
};