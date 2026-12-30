const xml2js = require("xml2js");
const parser = new xml2js.Parser();
const User = require("../../shared/models/User");
const { serializeUser } = require("../../shared/utils/userSerialize");
const { getHostingDomainProvider } = require("./domainProvider");
const { isCloudflareDomainProvider } = require("../../shared/config/domainProvider");
const { validateCustomDomainHostname } = require("./customDomainHostname");
const { presentationForStoredDomain } = require("./domainPresentation");
const { createDomainMapping } = require("./DomainRouter/DomainRouter.service");
const { isByodOwnedPortfolioAttachEnabled } = require("../../shared/config/byodOwnedPortfolioAttach");
const { isByodCanonicalDomainEnabled } = require("../../shared/config/byodCanonicalDomain");
const {
  normalizeDomain,
  findUserDomainByHostname,
} = require("./DomainRouter/utils/domainHelpers");
const { isByodReadStatusHardeningEnabled } = require("../../shared/config/byodReadStatusHardening");
const { isByodVerifyRouteSyncEnabled } = require("../../shared/config/byodVerifyRouteSync");
const DomainRoute = require("./DomainRouter/DomainRouter.model");
const { mergeUserDnsRecords } = require("./DomainRouter/domainRouteDnsMerge");
const crypto = require("crypto");
const { isOnboardingPrivacyHardeningEnabled } = require("../../shared/config/onboardingPrivacyHardening");
const {
  errorDetailForLogOnboarding,
  errorMessageForLogOnboarding,
} = require("../../shared/logging/logSafeError");

function onboardingPrivacyRef(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 12);
}

function userDomainUpdateFilter(userId, domainRecord, storedDomainName) {
  if (domainRecord._id) {
    return { _id: userId, "domains._id": domainRecord._id };
  }
  return { _id: userId, "domains.domain": storedDomainName };
}

async function markUserDomainActive(userId, domainRecord, domainName, storedDomainName) {
  if (isByodCanonicalDomainEnabled()) {
    const result = await User.updateOne(userDomainUpdateFilter(userId, domainRecord, storedDomainName), {
      $set: {
        "domains.$.status": "active",
        "domains.$.dnsConfigured": true,
      },
    });
    return result.matchedCount > 0;
  }
  const result = await User.updateOne(
    { _id: userId, "domains.domain": domainName },
    {
      $set: {
        "domains.$.status": "active",
        "domains.$.dnsConfigured": true,
      },
    }
  );
  return result.matchedCount > 0;
}

async function persistUserDomainDnsRecords(userId, domainRecord, storedDomainName, dnsRecords) {
  const payload = Array.isArray(dnsRecords) && dnsRecords.length > 0 ? dnsRecords : undefined;
  const result = await User.updateOne(userDomainUpdateFilter(userId, domainRecord, storedDomainName), {
    $set: {
      "domains.$.dnsRecords": payload,
    },
  });
  return result.matchedCount > 0;
}

const determinePortfolioPath = ({ user, domainConfig }) => {
  if (!user || !domainConfig) {
    return null;
  }

  const portfolioId = domainConfig.portfolioId;
  if (!portfolioId) {
    return null;
  }

  const rawIndustry =
    domainConfig.industry || user.industry || domainConfig.portfolioType || "";
  const industry = typeof rawIndustry === "string" ? rawIndustry.toLowerCase() : "";
  const username = user.username || user.email?.split("@")[0];

  switch (industry) {
    case "handyman":
      return `/portfolios/handyman/${portfolioId}`;
    case "photographer":
      return `/portfolios/photographer/${portfolioId}`;
    case "local_vendor":
    case "local-vendor":
    case "vendor":
      if (username) {
        return `/portfolios/vendor/${username}/${portfolioId}`;
      }
      return `/portfolios/localVendor`;
    case "project-manager":
      if (username) {
        return `/portfolios/project-manager/${username}/${portfolioId}`;
      }
    default:
      return null;
  }
};

function determinePortfolioPathHardened({ user, domainConfig }) {
  if (!user || !domainConfig) {
    return null;
  }

  const portfolioId = domainConfig.portfolioId;
  if (!portfolioId) {
    return null;
  }

  const rawIndustry =
    domainConfig.industry || user.industry || domainConfig.portfolioType || "";
  const industry = typeof rawIndustry === "string" ? rawIndustry.toLowerCase() : "";
  const username = user.username;

  switch (industry) {
    case "handyman":
      return `/portfolios/handyman/${portfolioId}`;
    case "photographer":
      return `/portfolios/photographer/${portfolioId}`;
    case "local_vendor":
    case "local-vendor":
    case "vendor":
      if (username) {
        return `/portfolios/vendor/${username}/${portfolioId}`;
      }
      return `/portfolios/localVendor`;
    case "project-manager":
      if (username) {
        return `/portfolios/project-manager/${username}/${portfolioId}`;
      }
      break;
    default:
      break;
  }
  return null;
}

function sanitizeLookupHostname(input) {
  return String(input || "")
    .replace(/[^a-zA-Z0-9.-]/g, "")
    .toLowerCase();
}

function selectActiveDomainConfig(user, requestedHostname) {
  const cleaned = sanitizeLookupHostname(requestedHostname);
  const apex = normalizeDomain(cleaned);
  if (!apex || !user?.domains) return null;

  const hostVariants = new Set([apex, `www.${apex}`]);
  const actives = user.domains.filter(
    (entry) =>
      entry?.status === "active" &&
      hostVariants.has(String(entry.domain || "").toLowerCase())
  );
  if (actives.length === 0) return null;

  const exact = actives.find((entry) => String(entry.domain).toLowerCase() === cleaned);
  if (exact) return exact;

  if (cleaned.startsWith("www.")) {
    const wwwEntry = actives.find((entry) => String(entry.domain).toLowerCase() === `www.${apex}`);
    if (wwwEntry) return wwwEntry;
  }

  const apexEntry = actives.find((entry) => String(entry.domain).toLowerCase() === apex);
  return apexEntry || actives[0];
}

const parseVercelErrorResponse = (error) => {
  if (!error) {
    return {};
  }

  const rawBody =
    error.body ||
    error.parsedBody ||
    error.originalError?.body ||
    error.originalError?.parsedBody ||
    null;

  let parsedBody = null;
  if (rawBody) {
    if (typeof rawBody === "string") {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = null;
      }
    } else if (typeof rawBody === "object") {
      parsedBody = rawBody;
    }
  }

  const apiError = parsedBody?.error;
  const message =
    apiError?.message || error.humanMessage || error.message || "Vercel request failed";

  return {
    message,
    code: error.code || apiError?.code,
    body: parsedBody,
    verification: error.verification || parsedBody?.verification,
  };
};

const { getMainDomain } = require("../../shared/config/mainDomain");

function formatDnsRecords(domain, providerResult) {
  if (Array.isArray(providerResult?.records) && providerResult.records.length > 0) {
    return providerResult.records;
  }
  const records = [];
  const verification = Array.isArray(providerResult?.verification) ? providerResult.verification : [];
  for (const entry of verification) {
    if (!entry || typeof entry !== "object") continue;
    records.push({
      type: entry.type || "TXT",
      host: entry.domain || entry.name || entry.host || domain,
      value: entry.value,
    });
  }
  if (records.length === 0) {
    records.push({
      type: "CNAME",
      host: domain,
      value: getMainDomain(),
    });
  }
  return records;
}

function parseProviderError(error) {
  if (!error) return {};
  if (error.name === "CloudflareAPIError") {
    return {
      message: error.message,
      code: error.code,
      body: error.body,
      verification: error.body?.result?.ssl?.validation_records,
    };
  }
  return parseVercelErrorResponse(error);
}

function providerLabel(provider) {
  return provider?.name === "cloudflare" ? "Cloudflare" : "Vercel";
}

const addDomainToUser = async (userId, domain, portfolioId, options = {}) => {
  if (!userId) {
    throw new Error("User ID is required to associate domain");
  }

  let changedPortfolioId =
    Array.isArray(portfolioId) && portfolioId.length > 0
      ? portfolioId[0]
      : portfolioId || null;

  const domainEntry = {
    domain,
    portfolioId: changedPortfolioId,
    type: options.type || "platform",
    status: options.status || (options.dnsConfigured ? "active" : "pending"),
    dnsConfigured: options.dnsConfigured ?? false,
    registeredAt: options.registeredAt || new Date(),
    expiresAt: options.expiresAt,
    autoRenew: options.autoRenew ?? true,
    hostingProvider: options.hostingProvider,
    dnsRecords: options.dnsRecords,
    dnsInstructions: options.dnsInstructions,
    apexGuidance: options.apexGuidance,
  };

  Object.keys(domainEntry).forEach((key) => {
    if (domainEntry[key] === undefined) {
      delete domainEntry[key];
    }
  });

  await User.updateOne({ _id: userId }, { $pull: { domains: { domain } } });

  const updateOps = {
    $push: { domains: domainEntry },
  };

  if (isOnboardingPrivacyHardeningEnabled()) {
    console.log(
      `Associating domain domain_ref=${onboardingPrivacyRef(domain)} user_ref=${onboardingPrivacyRef(userId)} portfolio_ref=${onboardingPrivacyRef(changedPortfolioId || "none")}`
    );
  } else {
    console.log(`Associating domain ${domain} with user ${userId} and portfolio ${portfolioId}`);
  }

  return User.findByIdAndUpdate(userId, updateOps, { new: true });
};

const domainService = {
  // this checks if a domain is available and if it is premium
  getDomain: async (req, res) => {
    //
    try {
      const domain = req.params.domain; // this is the domain to check
      if (!domain) {
        return res.status(400).json({ error: "Domain is required" });
      }
      // this a sandbox url for testing purposes change to production url when ready
      // example : https://api.sandbox.namecheap.com/xml.response?ApiUser=jacksangl&ApiKey=...&Command=namecheap.domains.check&DomainList=example.com
      const params = new URLSearchParams({
        ApiUser: process.env.NAMECHEAP_USERNAME,
        ApiKey: process.env.NAMECHEAP_API_KEY,
        UserName: process.env.NAMECHEAP_USERNAME,
        Command: "namecheap.domains.check",
        ClientIp: process.env.NAMECHEAP_CLIENT_IP,
        DomainList: domain,
      });

      // sets the url for the namecheap api
      const url = `${process.env.NAMECHEAP_URL}?${params.toString()}`;
      const controller = new AbortController();
      let response;
      // if the response takes 10 seconds, abort the request
      const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 second timeout+
      try {
        response = await fetch(url);
      } finally {
        clearTimeout(timeoutId);
      }

      // checks if the response is ok
      if (!response.ok) {
        throw new Error(`Failed to fetch domains. Status: ${response.status}`);
      }

      // parses the response to xml
      const xmlResponse = await response.text();
      // parses the xml response to a javascript object
      parser.parseString(xmlResponse, (err, result) => {
        if (err) {
          return res.status(500).json({ error: `Failed to parse XML: ${err.message}` });
        }

        // checks if the api response is ok
        try {
          const apiResponse = result.ApiResponse;

          // Check if the API returned an error
          if (apiResponse.$.Status === "ERROR") {
            const errorMsg = apiResponse.Errors[0].Error[0]._;
            const errorCode = apiResponse.Errors[0].Error[0].$.Number;
            return res.status(400).json({
              error: errorMsg,
              code: errorCode,
              details: "Namecheap API error",
            });
          }

          // Check if CommandResponse exists (successful response)
          if (
            !apiResponse.CommandResponse ||
            !apiResponse.CommandResponse[0] ||
            !apiResponse.CommandResponse[0].DomainCheckResult
          ) {
            return res.status(502).json({ error: "Invalid API response structure" });
          }

          // gets the domain check result
          const domainCheckResult = apiResponse.CommandResponse[0].DomainCheckResult[0].$;
          // cleans the result
          const cleanResult = {
            domain: domainCheckResult.Domain,
            available: domainCheckResult.Available === "true",
            isPremium: domainCheckResult.IsPremiumName === "true",
            premiumPrice: parseFloat(domainCheckResult.PremiumRegistrationPrice || 0),
            icannFee: parseFloat(domainCheckResult.IcannFee || 0),
          };

          res.status(200).json(cleanResult);
        } catch (parseError) {
          console.error("Error parsing API response:", parseError);
          res.status(500).json({ error: "Failed to process API response" });
        }
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: err.message });
    }
  },

  // Register domain through platform
  registerDomain: async (req, res) => {
    //
    try {
      let { domain, portfolioId, plan } = req.body;
      const userId = req.user?.id;

      portfolioId = Array.isArray(portfolioId) ? portfolioId[0] : portfolioId;

      const domainCheck = validateCustomDomainHostname(domain);
      if (!domainCheck.ok) {
        return res.status(domainCheck.status).json({ error: domainCheck.error });
      }
      domain = domainCheck.hostname;
      if (
        !process.env.USER_FIRST_NAME ||
        !process.env.USER_LAST_NAME ||
        !process.env.USER_ADDRESS1 ||
        !process.env.USER_CITY ||
        !process.env.USER_STATE ||
        !process.env.USER_ZIP ||
        !process.env.USER_COUNTRY ||
        !process.env.USER_PHONE ||
        !process.env.USER_EMAIL ||
        !process.env.USER_NAMESERVERS
      ) {
        return res.status(400).json({ error: "Registrant info is required" });
      }

      const params = new URLSearchParams({
        ApiUser: process.env.NAMECHEAP_USERNAME,
        ApiKey: process.env.NAMECHEAP_API_KEY,
        UserName: process.env.NAMECHEAP_USERNAME,
        Command: "namecheap.domains.create",
        ClientIp: process.env.NAMECHEAP_CLIENT_IP,

        DomainName: domain,
        Years: "1",

        RegistrantFirstName: process.env.USER_FIRST_NAME,
        RegistrantLastName: process.env.USER_LAST_NAME,
        RegistrantAddress1: process.env.USER_ADDRESS1,
        RegistrantCity: process.env.USER_CITY,
        RegistrantStateProvince: process.env.USER_STATE,
        RegistrantPostalCode: process.env.USER_ZIP,
        RegistrantCountry: process.env.USER_COUNTRY,
        RegistrantPhone: process.env.USER_PHONE,
        RegistrantEmailAddress: process.env.USER_EMAIL,
        Nameservers: process.env.USER_NAMESERVERS,
      });

      const fetchRes = await fetch(process.env.NAMECHEAP_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: params.toString(),
      });

      const xmlResponse = await fetchRes.text();
      parser.parseString(xmlResponse, async (err, result) => {
        if (err) {
          return res.status(500).json({ error: `Failed to parse XML: ${err.message}` });
        }
        const apiResponse = result.ApiResponse;

        let vercelResult = null;

        if (apiResponse.$.Status === "OK") {
          // Update user's domains in database
          try {
            //check database to see if the domain is already registered by any user
            try {
              await createDomainMapping({
                domain,
                user: { _id: userId },
                portfolioId: portfolioId || null,
                notes: "BYOD registration",
              });
              console.log(`Domain mapping created for ${domain} and user ${userId}`);
            } catch (error) {
              console.error("Error creating domain mapping:", error.message);
              return res.status(error.status || 500).json({
                error: error.message || "Internal server error",
              });
            }

            // Add domain to Vercel project
            try {
              const provider = getHostingDomainProvider();
              vercelResult = await provider.addDomain(domain);
              console.log(`Domain ${domain} added to ${providerLabel(provider)} project`);
            } catch (vercelErr) {
              console.error("Hosting provider add domain error:", vercelErr.message);
              // Continue even if Vercel fails
            }

            // Add domain to user's domains array
            const isVerified = vercelResult?.verified === true;

            const regRecords = vercelResult
              ? formatDnsRecords(domain, vercelResult)
              : [];
            const regInstructions = {
              dns: `Add CNAME record: ${domain} -> ${getMainDomain()}`,
              verification: `Visit ${domain} once DNS propagates`,
            };
            const regProvider = getHostingDomainProvider();
            const regUsingCloudflare = regProvider?.name === "cloudflare";
            await addDomainToUser(userId, domain, portfolioId, {
              type: "platform",
              dnsConfigured: isVerified,
              status: isVerified ? "active" : "pending_verification",
              expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000), // 1 year from now
              autoRenew: true,
              hostingProvider: regUsingCloudflare ? "cloudflare" : "vercel",
              dnsRecords: regRecords.length ? regRecords : undefined,
              dnsInstructions: regInstructions,
              apexGuidance: regUsingCloudflare ? vercelResult?.apexGuidance : undefined,
            });

            console.log(
              `Domain ${domain} successfully linked to portfolio ${portfolioId} for user ${userId}`
            );
          } catch (dbErr) {
            console.error("Database update error:", dbErr);
          }
        }

        const domainRegistration =
          apiResponse?.CommandResponse?.[0]?.DomainCreateResult?.[0]?.$;

        // Check for Namecheap API errors
        if (apiResponse.$.Status === "ERROR") {
          const errorMsg =
            apiResponse.Errors?.[0]?.Error?.[0]?._ || "Registration failed";
          const errorCode = apiResponse.Errors?.[0]?.Error?.[0]?.$.Number;
          return res.status(400).json({
            error: errorMsg,
            code: errorCode,
            details: "Namecheap domain registration error",
          });
        }

        const isVerified = vercelResult?.verified === true;
        const responseStatus =
          apiResponse.$.Status === "OK" && isVerified ? "active" : "pending_verification";

        return res.status(200).json({
          message: "Domain registration initiated",
          domain: domain,
          portfolioId: portfolioId || null,
          plan: plan || null,
          status: responseStatus,
          apiResponse: domainRegistration,
        });
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: err.message });
    }
  },

  // Configure custom domain (BYOD)

  configureCustomDomain: async (req, res) => {
    try {
      let { domain, portfolioId } = req.body;
      const userId = req.user?._id || req.user?.id;

      if (Array.isArray(portfolioId)) {
        if (isByodOwnedPortfolioAttachEnabled()) {
          return res.status(400).json({ error: "portfolioId must be a single portfolio id" });
        }
        portfolioId = portfolioId[0];
      }

      const domainCheck = validateCustomDomainHostname(domain);
      if (!domainCheck.ok) {
        return res.status(domainCheck.status).json({ error: domainCheck.error });
      }
      domain = domainCheck.hostname;
      const storageDomain =
        isByodCanonicalDomainEnabled() ? normalizeDomain(domain) || domain : domain;
      const usingCloudflare = isCloudflareDomainProvider();

      //check database to see if the domain is already registered by any user
      try {
        await createDomainMapping({
          domain: storageDomain,
          user: req.user,
          portfolioId: portfolioId || null,
          notes: "BYOD registration",
          allowOwnedPortfolioLookup: isByodOwnedPortfolioAttachEnabled(),
        });
        if (isOnboardingPrivacyHardeningEnabled()) {
          console.log(
            `Domain mapping created domain_ref=${onboardingPrivacyRef(domain)} user_ref=${onboardingPrivacyRef(userId)}`
          );
        } else {
          console.log(`Domain mapping created for ${domain} and user ${userId}`);
        }
      } catch (error) {
        const mappingStatus = error.status || 500;
        if (isOnboardingPrivacyHardeningEnabled()) {
          console.error("Error creating domain mapping:", errorMessageForLogOnboarding(error));
          return res.status(mappingStatus).json({
            error: mappingStatus >= 500 ? "Internal server error" : error.message || "Internal server error",
          });
        }
        console.error("Error creating domain mapping:", error.message);
        return res.status(mappingStatus).json({
          error: error.message || "Internal server error",
        });
      }

      // Add domain to Vercel project
      const provider = getHostingDomainProvider();
      let vercelResult;
      try {
        vercelResult = await provider.addDomain(storageDomain);
        if (isOnboardingPrivacyHardeningEnabled()) {
          console.log(
            `Custom domain added to ${providerLabel(provider)} project domain_ref=${onboardingPrivacyRef(storageDomain)}`
          );
        } else {
          console.log(`Custom domain ${storageDomain} added to ${providerLabel(provider)} project`);
        }
      } catch (vercelErr) {
        const vercelError = parseProviderError(vercelErr);
        console.error(
          "Hosting provider add domain error:",
          errorMessageForLogOnboarding(vercelErr)
        );
        const statusCode = vercelErr.statusCode || 500;
        const detailMessage =
          typeof vercelError.message === "string"
            ? vercelError.message
            : `Failed to add domain to ${providerLabel(provider)}`;

        try {
          await DomainRoute.deleteOne({ domain: storageDomain, userId });
          if (isOnboardingPrivacyHardeningEnabled()) {
            console.log(
              `Domain mapping deleted after hosting provider failure domain_ref=${onboardingPrivacyRef(storageDomain)} user_ref=${onboardingPrivacyRef(userId)}`
            );
          } else {
            console.log(
              `Domain mapping for ${storageDomain} and user ${userId} deleted due to hosting provider failure`
            );
          }
        } catch (deleteErr) {
          console.error(
            "Error deleting domain mapping after hosting provider failure:",
            errorMessageForLogOnboarding(deleteErr)
          );
        }
        if (isOnboardingPrivacyHardeningEnabled()) {
          const body = {
            error: `Failed to add domain to ${providerLabel(provider)}`,
          };
          if (vercelError.code) body.code = vercelError.code;
          if (vercelError.verification) body.verification = vercelError.verification;
          return res.status(statusCode).json(body);
        }
        return res.status(statusCode).json({
          error: `Failed to add domain to ${providerLabel(provider)}`,
          message: detailMessage,
          code: vercelError.code,
          verification: vercelError.verification || null,
          details: detailMessage,
          meta:
            vercelError.body && typeof vercelError.body === "object"
              ? vercelError.body
              : undefined,
        });
      }

      // add the domain to the user's domains array
      // could change to bring in the type.
      const isVerified = vercelResult?.verified === true;

      const records = formatDnsRecords(storageDomain, vercelResult);

      const instructions = {
        dns: `Add CNAME record: ${storageDomain} -> ${getMainDomain()}`,
        verification: `Visit ${storageDomain} once DNS propagates`,
      };
      if (usingCloudflare && records.length) {
        instructions.dns = "Configure the DNS records listed in records[]";
      }

      const hostingProvider = usingCloudflare ? "cloudflare" : "vercel";
      const apexGuidance = usingCloudflare ? vercelResult?.apexGuidance || null : undefined;

      await addDomainToUser(userId, storageDomain, portfolioId, {
        type: "byod",
        dnsConfigured: isVerified,
        status: isVerified ? "active" : "pending_verification",
        hostingProvider,
        dnsRecords: records.length ? records : undefined,
        dnsInstructions: instructions,
        apexGuidance: apexGuidance || undefined,
      });

      const payload = {
        message: "Custom domain configured - please verify DNS settings",
        domain: storageDomain,
        portfolioId: portfolioId || null,
        status: isVerified ? "active" : "pending_verification",
        records,
        verification: vercelResult?.verification,
        instructions,
      };
      if (usingCloudflare) {
        payload.provider = provider.name;
        payload.apexGuidance = apexGuidance;
      }

      res.status(200).json(payload);
    } catch (err) {
      if (isOnboardingPrivacyHardeningEnabled()) {
        console.error("configureCustomDomain error:", errorDetailForLogOnboarding(err));
        return res.status(500).json({ error: "Internal server error" });
      }
      console.error(err);
      return res.status(500).json({ error: err.message });
    }
  },

  // Get current authenticated user's domains
  getMyDomains: async (req, res) => {
    try {
      const user = req.user; // Set by auth middleware

      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      const domains = (user.domains || []).map((entry) => presentationForStoredDomain(entry));

      res.status(200).json({
        user: {
          id: user._id,
          email: user.email,
          username: user.username,
        },
        domains,
        portfolios: user.portfolios || [],
        message: "User domains retrieved successfully",
      });
    } catch (err) {
      if (isOnboardingPrivacyHardeningEnabled()) {
        console.error("getMyDomains error:", errorDetailForLogOnboarding(err));
        return res.status(500).json({ error: "Internal server error" });
      }
      console.error(err);
      return res.status(500).json({ error: "Internal server error" });
    }
  },

  // Lookup portfolio by custom domain (PUBLIC endpoint)
  lookupPortfolioByDomain: async (req, res) => {
    try {
      let domain = req.params.domain;

      domain = domain.replace(/[^a-zA-Z0-9.-]/g, "").toLowerCase();

      if (!domain) {
        return res.status(400).json({
          error: "Invalid domain format",
          message: "Domain contains invalid characters",
        });
      }

      if (isOnboardingPrivacyHardeningEnabled()) {
        console.log(`Looking up portfolio for domain_ref=${onboardingPrivacyRef(domain)}`);
      } else {
        console.log(`Looking up portfolio for domain: ${domain}`);
      }

      if (!isByodReadStatusHardeningEnabled()) {
        const user = await User.findOne({
          "domains.domain": domain,
          "domains.status": "active",
        });

        if (!user) {
          return res.status(404).json({
            error: "Domain not found",
            message: "No portfolio found for this domain",
          });
        }

        const domainConfig = user.domains.find((d) => d.domain === domain);

        const portfolioPath = determinePortfolioPath({
          user,
          domainConfig:
            typeof domainConfig?.toObject === "function"
              ? domainConfig.toObject()
              : domainConfig,
        });

        if (isOnboardingPrivacyHardeningEnabled()) {
          console.log(`Found domain mapping user_ref=${onboardingPrivacyRef(user._id)}`);
        } else {
          console.log(`Found domain for user ID: ${user._id}`);
        }

        return res.json({
          success: true,
          domain: domain,
          portfolioId: domainConfig.portfolioId,
          portfolioPath,
          user: {
            username: user.username,
            firstName: user.firstName,
            lastName: user.lastName,
            industry: user.industry,
          },
        });
      }

      const apex = normalizeDomain(domain);
      if (!apex) {
        return res.status(400).json({
          error: "Invalid domain format",
          message: "Domain contains invalid characters",
        });
      }

      const user = await User.findOne({
        domains: {
          $elemMatch: {
            domain: { $in: [apex, `www.${apex}`] },
            status: "active",
          },
        },
      });

      if (!user) {
        return res.status(404).json({
          error: "Domain not found",
          message: "No portfolio found for this domain",
        });
      }

      const domainConfig = selectActiveDomainConfig(user, domain);
      if (!domainConfig) {
        return res.status(404).json({
          error: "Domain not found",
          message: "No portfolio found for this domain",
        });
      }

      const plainConfig =
        typeof domainConfig?.toObject === "function" ? domainConfig.toObject() : domainConfig;

      const portfolioPath = determinePortfolioPathHardened({ user, domainConfig: plainConfig });

      if (isOnboardingPrivacyHardeningEnabled()) {
        console.log(`Found domain mapping user_ref=${onboardingPrivacyRef(user._id)}`);
      } else {
        console.log(`Found domain for user ID: ${user._id}`);
      }

      return res.json({
        success: true,
        domain: domain,
        portfolioId: plainConfig.portfolioId,
        portfolioPath,
        user: {
          username: user.username,
        },
      });
    } catch (error) {
      console.error("Error looking up domain:", errorMessageForLogOnboarding(error));
      res.status(500).json({
        error: "Internal server error",
      });
    }
  },

  verifyDNS: async (req, res) => {
    try {
      const user = req.user;
      const domainName = req.params.domain;

      if (!user) {
        return res.status(401).json({ error: "User not authenticated" });
      }

      let userRecord;
      let domainRecord;
      if (isByodCanonicalDomainEnabled()) {
        userRecord = await User.findOne({ _id: user._id });
        if (!userRecord) {
          return res.status(404).json({ error: "Domain not found" });
        }
        domainRecord = findUserDomainByHostname(userRecord.domains, domainName);
      } else {
        userRecord = await User.findOne({
          _id: user._id,
          "domains.domain": domainName,
        });
        if (!userRecord) {
          return res.status(404).json({ error: "Domain not found" });
        }
        domainRecord = userRecord.domains.find((d) => d.domain === domainName);
      }

      if (!domainRecord) {
        return res.status(404).json({ error: "Domain not found" });
      }

      const storedDomainName = domainRecord.domain;
      const verifyRouteSync = isByodVerifyRouteSyncEnabled();

      if (domainRecord.status === "active") {
        return res.status(200).json({ message: "Domain is already active" });
      }

      if (verifyRouteSync) {
        if (domainRecord.status === "suspended" || domainRecord.status === "expired") {
          return res.status(409).json({ error: "Domain cannot be verified in current status" });
        }
      }

      const provider = getHostingDomainProvider();
      const verifyHost = isByodCanonicalDomainEnabled() ? storedDomainName : domainName;
      const dnsVerified = await provider.verifyDomain(verifyHost);

      if (dnsVerified.verified) {
        if (verifyRouteSync) {
          const activation = await DomainRoute.activateRouteAfterByodVerification({
            userId: user._id,
            domain: storedDomainName,
            portfolioId: domainRecord.portfolioId,
          });
          if (activation.outcome === "error") {
            return res.status(500).json({ error: "Failed to activate domain route" });
          }

          try {
            const updated = await markUserDomainActive(
              user._id,
              domainRecord,
              domainName,
              storedDomainName
            );
            if (!updated) {
              return res.status(500).json({ error: "Failed to update domain status" });
            }
          } catch (updateErr) {
            console.error("Domain status update failed:", errorMessageForLogOnboarding(updateErr));
            return res.status(500).json({ error: "Failed to update domain status" });
          }
        } else if (isByodCanonicalDomainEnabled()) {
          const updateFilter = domainRecord._id
            ? { _id: user._id, "domains._id": domainRecord._id }
            : { _id: user._id, "domains.domain": storedDomainName };
          await User.updateOne(updateFilter, {
            $set: {
              "domains.$.status": "active",
              "domains.$.dnsConfigured": true,
            },
          });
        } else {
          await User.updateOne(
            { _id: user._id, "domains.domain": domainName },
            {
              $set: {
                "domains.$.status": "active",
                "domains.$.dnsConfigured": true,
              },
            }
          );
        }

        return res.status(200).json({
          message: "Domain verified and activated",
          domain: isByodCanonicalDomainEnabled() ? storedDomainName : domainName,
        });
      }

      if (!isCloudflareDomainProvider()) {
        return res.status(400).json({
          message: "DNS verification failed",
          details: dnsVerified.verification || null,
        });
      }

      const lifecycleStatus = dnsVerified.status || "pending";
      const message =
        lifecycleStatus === "failed"
          ? "DNS verification failed"
          : "DNS verification pending";

      let responseRecords = dnsVerified.records || null;
      if (verifyRouteSync) {
        const merged = mergeUserDnsRecords(domainRecord.dnsRecords, dnsVerified.verification);
        if (merged.length > 0) {
          responseRecords = merged;
          try {
            await persistUserDomainDnsRecords(
              user._id,
              domainRecord,
              storedDomainName,
              merged
            );
          } catch (persistErr) {
            console.error(
              "Persist pending DNS records failed:",
              errorMessageForLogOnboarding(persistErr)
            );
          }
        }
      }

      return res.status(lifecycleStatus === "failed" ? 400 : 202).json({
        message,
        domain: isByodCanonicalDomainEnabled() ? storedDomainName : domainName,
        status: lifecycleStatus,
        reason: dnsVerified.reason || null,
        provider: provider.name,
        verification: dnsVerified.verification || null,
        records: responseRecords,
      });
    } catch (error) {
      console.error("DNS Failed:", error.message);
      res.status(500).json({ error: "Internal server error" });
    }
  },

  deleteDomain: async (req, res) => {
    try {
      const userId = req.user._id;
      const domainId = req.params.domainId;

      if (!userId) {
        return res.status(401).json({ error: "User not authenticated" });
      }

      if (!domainId) {
        return res.status(400).json({ error: "Domain ID is required for deletion." });
      }

      const existingUser = await User.findById(userId).select("domains");
      if (!existingUser) {
        return res.status(404).json({ error: "User not found" });
      }

      const domainEntry = (existingUser.domains || []).find(
        (entry) => String(entry._id) === String(domainId)
      );

      let providerCleanupPending = false;
      if (domainEntry?.domain && isCloudflareDomainProvider()) {
        const provider = getHostingDomainProvider();
        try {
          await provider.removeDomain(domainEntry.domain);
        } catch (removeErr) {
          providerCleanupPending = true;
          console.warn(
            `[domains] cloudflare remove failed userId=${String(userId)} domainId=${String(domainId)}`
          );
        }
      }

      const updatedUser = await User.findByIdAndUpdate(
        userId,
        {
          $pull: {
            domains: {
              _id: domainId,
            },
          },
        },
        {
          new: true,
        }
      );
      if (!updatedUser) {
        return res.status(404).json({ error: "Error deleting domain." });
      }

      const body = {
        message: "Domain successfully deleted.",
        user: serializeUser(updatedUser, { includeEmail: true }),
      };
      if (providerCleanupPending) {
        body.providerCleanupPending = true;
      }
      return res.status(200).json(body);
    } catch (error) {
      console.error("deleteDomain Failed in domainService.js:", error.message);
      res.status(500).json({ error: "Internal server error" });
    }
  },
};
domainService.addDomainToUser = addDomainToUser;
module.exports = domainService;
