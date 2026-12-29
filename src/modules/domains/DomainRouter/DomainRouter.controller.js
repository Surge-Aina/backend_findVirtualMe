const mongoose = require("mongoose");
const DomainRoute = require("./DomainRouter.model");
const axios = require("axios");
const { createDomainMapping } = require("./DomainRouter.service");
const {
  normalizeDomain,
  getPortfolioMeta,
  findUserDomainByHostname,
} = require("./utils/domainHelpers");
const { isByodCanonicalDomainEnabled } = require("../../../shared/config/byodCanonicalDomain");
const { resolveOwnedPortfolioMeta } = require("./utils/ownedPortfolioMeta");
const { isByodOwnedPortfolioAttachEnabled } = require("../../../shared/config/byodOwnedPortfolioAttach");
const { isDomainRouteWriteHardeningEnabled } = require("../../../shared/config/domainRouteWriteHardening");
const { validateCustomDomainHostname } = require("../customDomainHostname");
const { getHostingDomainProvider } = require("../domainProvider");
const { addDomainToUser } = require("../domain.service");
const { presentationForStoredDomain } = require("../domainPresentation");
const { getDomainProviderName } = require("../../../shared/config/domainProvider");
const Portfolio = require("../../portfolios/models/Portfolio");
const User = require("../../../shared/models/User");
const vercelService = require("../vercel.service");
const { templateToPortfolioType } = require("../../../shared/utils/templateToPortfolioType");
const {
  extractPlatformCustomerSlugFromHostname,
  RESERVED_PLATFORM_LABELS,
} = require("../../../shared/utils/platformSubdomain");
const { errorDetailForLogOnboarding } = require("../../../shared/logging/logSafeError");

function hostingProviderForDomainRecord(existing) {
  if (existing?.hostingProvider) return existing.hostingProvider;
  return getDomainProviderName();
}

function rejectInvalidPortfolioId(portfolioId) {
  if (portfolioId == null || portfolioId === "") return null;
  if (Array.isArray(portfolioId) || (typeof portfolioId === "object" && portfolioId !== null)) {
    return { message: "Invalid portfolioId", status: 400 };
  }
  const asString = String(portfolioId);
  if (!mongoose.Types.ObjectId.isValid(asString)) {
    return { message: "Invalid portfolioId", status: 400 };
  }
  return null;
}

// ----------------- CREATE -----------------

// POST /api/domains
exports.createDomainRoute = async (req, res) => {
  try {
    if (isDomainRouteWriteHardeningEnabled()) {
      const { domain } = req.body;
      if (typeof domain !== "string") {
        return res.status(400).json({ message: "Domain is required" });
      }
      const domainCheck = validateCustomDomainHostname(domain);
      if (!domainCheck.ok) {
        return res.status(domainCheck.status).json({ message: domainCheck.error });
      }
    }

    const mapping = await createDomainMapping({
      domain: req.body.domain,
      portfolioId: req.body.portfolioId,
      notes: req.body.notes,
      user: req.user,
      allowOwnedPortfolioLookup: isByodOwnedPortfolioAttachEnabled(),
    });

    res.status(201).json(mapping);
  } catch (err) {
    console.error("Create domain route error:", errorDetailForLogOnboarding(err));

    if (isDomainRouteWriteHardeningEnabled() && (err.code === 11000 || err.code === "11000")) {
      return res.status(409).json({ message: "Domain already mapped" });
    }

    const status = err.status || 500;
    const message =
      isDomainRouteWriteHardeningEnabled() && status >= 500
        ? "Server error"
        : err.message || "Server error";

    res.status(status).json({ message });
  }
};


// ----------------- READ -----------------

// GET /api/domains
exports.getMyDomainRoutes = async (req, res) => {
  try {
    const userId = req.user._id;

    const [routes, user] = await Promise.all([
      DomainRoute.find({ userId }).sort({ createdAt: -1 }).lean(),
      User.findById(userId).select("domains").lean(),
    ]);

    const metaByDomain = new Map();
    for (const entry of user?.domains || []) {
      const presented = presentationForStoredDomain(entry);
      if (presented?.domain) metaByDomain.set(presented.domain, presented);
    }

    const defaultProvider = getDomainProviderName();
    const enriched = routes.map((route) => {
      const meta = isByodCanonicalDomainEnabled()
        ? presentationForStoredDomain(findUserDomainByHostname(user?.domains || [], route.domain))
        : metaByDomain.get(route.domain);
      const provider = meta?.provider || defaultProvider;
      const row = { ...route, provider };
      if (meta?.records?.length) row.records = meta.records;
      if (meta?.instructions) row.instructions = meta.instructions;
      if (meta?.apexGuidance) row.apexGuidance = meta.apexGuidance;
      if (meta?.status) row.status = meta.status;
      return row;
    });

    res.json(enriched);
  } catch (err) {
    console.error("Get domain routes error:", errorDetailForLogOnboarding(err));
    res.status(500).json({ message: "Server error" });
  }
};

// ----------------- UPDATE -----------------

// PATCH /api/domains/:id
exports.updateDomainRoute = async (req, res) => {
  try {
    const user = req.user;
    const userId = user._id;
    const { id } = req.params;
    const { domain, portfolioId, isActive, notes } = req.body;

    const route = await DomainRoute.findById(id);
    if (!route) {
      return res.status(404).json({
        message: "Mapping not found"
      });
    }

    // Ownership check
    if (!route.userId.equals(userId)) {
      return res.status(403).json({
        message: "Access denied"
      });
    }

  const hardened = isDomainRouteWriteHardeningEnabled();
  const previousDomain = route.domain;

  if (hardened) {
    if (domain !== undefined) {
      if (typeof domain !== "string") {
        return res.status(400).json({ message: "Domain is required" });
      }
      const domainCheck = validateCustomDomainHostname(domain);
      if (!domainCheck.ok) {
        return res.status(domainCheck.status).json({ message: domainCheck.error });
      }
    }
    if (portfolioId !== undefined) {
      const portfolioErr = rejectInvalidPortfolioId(portfolioId);
      if (portfolioErr) {
        return res.status(portfolioErr.status).json({ message: portfolioErr.message });
      }
    }
    if (isActive !== undefined && typeof isActive !== "boolean") {
      return res.status(400).json({ message: "Invalid isActive" });
    }
    if (notes !== undefined && notes !== null) {
      if (typeof notes !== "string") {
        return res.status(400).json({ message: "Invalid notes" });
      }
      if (notes.length > 1000) {
        return res.status(400).json({ message: "Invalid notes" });
      }
    }
  }

  let hostnameChanged = false;

    // Domain update with collision check
    if (domain) {
      const normalized = hardened
        ? normalizeDomain(validateCustomDomainHostname(domain).hostname || domain)
        : normalizeDomain(domain);
      hostnameChanged = hardened && normalizeDomain(previousDomain) !== normalized;

      const existing = await DomainRoute.findOne({
        domain: normalized,
        _id: { $ne: route._id }
      });

      if (existing) {
        return res.status(409).json({
          message: "Domain already mapped"
        });
      }

      route.domain = normalized;
    }

    if (hardened && hostnameChanged) {
      await User.updateOne({ _id: userId }, { $pull: { domains: { domain: previousDomain } } });
      route.isActive = false;
    }

    // Portfolio update — verify ownership and refresh routing fields
    if (portfolioId) {
      if (isByodOwnedPortfolioAttachEnabled()) {
        const portfolio = await resolveOwnedPortfolioMeta(user, portfolioId, {
          allowOwnedPortfolioLookup: true,
        });
        if (!portfolio) {
          return res.status(403).json({
            message: "You do not own this portfolio",
          });
        }
        route.portfolioId = portfolio.portfolioId;
        route.portfolioType = portfolio.portfolioType;
      } else {
        const portfolio = user.portfolios.find(
          (p) => p.portfolioId?.toString() === portfolioId.toString()
        );
        if (!portfolio) {
          return res.status(403).json({
            message: "You do not own this portfolio",
          });
        }
        route.portfolioId = portfolioId;
        route.portfolioType = portfolio.portfolioType;
      }
    }

    if (typeof isActive === "boolean") {
      route.isActive = isActive;
    }

    if (notes !== undefined) {
      route.notes = notes;
    }

    route.updatedBy = userId;
    await route.save();

    if (route.domain) {
      const userRecord = await User.findById(userId).select("domains").lean();
      const existing = isByodCanonicalDomainEnabled()
        ? findUserDomainByHostname(userRecord?.domains || [], route.domain)
        : (userRecord?.domains || []).find((d) => d.domain === route.domain);
      let dnsConfigured = existing?.dnsConfigured === true;
      let status = existing?.status || "pending_verification";

      if (hostnameChanged) {
        dnsConfigured = false;
        status = "pending";
      }

      if (portfolioId) {
        const verifyProvider = hardened ? getHostingDomainProvider() : vercelService;
        try {
          const verified = await verifyProvider.verifyDomain(route.domain);
          dnsConfigured = verified.verified === true;
          status = dnsConfigured ? "active" : hostnameChanged ? "pending" : "pending_verification";
          if (hardened && dnsConfigured) {
            route.isActive = true;
            await route.save();
          }
        } catch (_verifyErr) {
          dnsConfigured = false;
          if (hostnameChanged) {
            status = "pending";
          } else if (existing?.status) {
            status = existing.status === "active" ? "pending_verification" : existing.status;
          } else {
            status = "pending_verification";
          }
        }
      }

      const options = {
        type: existing?.type || "platform",
        status,
        dnsConfigured,
        registeredAt: existing?.registeredAt || route.createdAt,
        hostingProvider: hardened
          ? hostingProviderForDomainRecord(existing)
          : existing?.hostingProvider,
      };

      if (!hostnameChanged) {
        options.dnsRecords = existing?.dnsRecords;
        options.dnsInstructions = existing?.dnsInstructions;
        options.apexGuidance = existing?.apexGuidance;
      }

      await addDomainToUser(userId, route.domain, route.portfolioId, options);
    }

    res.json(route);
  } catch (err) {
    console.error("Update domain route error:", errorDetailForLogOnboarding(err));
    if (isDomainRouteWriteHardeningEnabled() && (err.code === 11000 || err.code === "11000")) {
      return res.status(409).json({ message: "Domain already mapped" });
    }
    const status = err.status || 500;
    const message =
      isDomainRouteWriteHardeningEnabled() && status >= 500
        ? "Server error"
        : err.message || "Server error";
    res.status(status).json({ message });
  }
};

// ----------------- DELETE -----------------

// DELETE /api/domains/:id
exports.deleteDomainRoute = async (req, res) => {
  try {
    const userId = req.user._id;
    const { id } = req.params;

    const route = await DomainRoute.findById(id);
    if (!route) {
      return res.status(404).json({
        message: "Mapping not found"
      });
    }

    // Ownership check
    if (!route.userId.equals(userId)) {
      return res.status(403).json({
        message: "Access denied"
      });
    }

    await route.deleteOne();
    res.json({
      message: "Mapping deleted"
    });
  } catch (err) {
    console.error("Delete domain route error:", errorDetailForLogOnboarding(err));
    res.status(500).json({ message: "Server error" });
  }
};

// exports.routingProxy = async (req, res) => {
  // try {
  //   const host =
  //     req.query.host?.toLowerCase() ||
  //     req.headers.host?.split(":")[0]?.toLowerCase();

  //   if (!host) {
  //     return res.status(400).send("Missing host");
  //   }

  //   const domain = host.replace(/^www\./, "");
  //   const path = "/" + (req.query.path || "").replace(/^\/+/, "");

  //   // 1. Look up the domain routing rules
  //   const route = await DomainRoute.findOne({
  //     domain,
  //     isActive: true
  //   }).lean();

  //   // 2. Determine the internal target path
  //   let targetPath;
  //   if (route) {
  //     targetPath = `/portfolios/${route.portfolioType}/${route.portfolioId}${path === "/" ? "" : path}`;
  //   } else {
  //     targetPath = path;
  //   }

  //   const frontend = process.env.FRONTEND_ORIGIN; 
    
  //   // If the request is for a page (no file extension), serve index.html
  //   // If it has an extension (.js, .css, .png), fetch the actual file.
  //   const hasExtension = /\.[a-z0-9]+$/i.test(path);
  //   const targetUrl = hasExtension 
  //     ? `${frontend}${targetPath}` 
  //     : `${frontend}/index.html`;

  //   console.log("ROUTING:", { domain, path, targetUrl });

  //   // 4. Proxy the request
  //   const response = await axios.get(targetUrl, {
  //     responseType: "stream",
  //     headers: {
  //       "user-agent": req.headers["user-agent"],
  //       "cookie": req.headers.cookie || "",
  //       // Pass the original host if your frontend logic needs it
  //       "x-forwarded-host": host 
  //     },
  //     // Prevent axios from throwing on 404s so you can pipe the 404 error instead
  //     validateStatus: () => true 
  //   });

  //   // 5. Pipe the response back to the browser
  //   res.status(response.status);
  //   res.set(response.headers);
  //   response.data.pipe(res);
  // } catch (err) {
  //   console.error("Routing proxy error:", err.message);
  //   res.status(500).send("Routing error");
  // }
// };

// ----------------- DOMAIN LOOKUP -----------------

exports.domainLookup = async (req, res) => {
  try {
    let domain;
    if (isDomainRouteWriteHardeningEnabled()) {
      const raw = req.query.domain;
      if (raw == null || raw === "") {
        return res.status(400).json({ error: "Domain is required" });
      }
      if (typeof raw !== "string") {
        return res.status(400).json({ error: "Invalid domain" });
      }
      const trimmed = raw.trim();
      if (!trimmed) {
        return res.status(400).json({ error: "Domain is required" });
      }
      if (trimmed.length > 253) {
        return res.status(400).json({ error: "Invalid domain" });
      }
      domain = normalizeDomain(trimmed);
    } else {
      domain = req.query.domain?.toLowerCase().replace(/^www\./, "");
    }

    const route = await DomainRoute.findOne({
      domain,
      isActive: true,
    }).lean();

    if (route) {
      return res.json({
        portfolioId: route.portfolioId,
        portfolioType: route.portfolioType,
      });
    }

    const slug = extractPlatformCustomerSlugFromHostname(domain);
    if (slug && !RESERVED_PLATFORM_LABELS.has(slug)) {
      const portfolio = await Portfolio.findOne({
        slug,
        visibility: "public",
      })
        .select("_id template")
        .lean();

      if (portfolio) {
        return res.json({
          portfolioId: portfolio._id,
          portfolioType: templateToPortfolioType(portfolio.template),
        });
      }
    }

    res.status(404).json({ error: "Domain not found" });
  } catch (err) {
    res.status(500).json({ error: "Lookup failed" });
  }
};