const { createRateLimiter, clientIp } = require("./rateLimit");
const {
  isPublicEditLogPmContactHardeningEnabled,
} = require("../config/publicEditLogPmContactHardening");
const optionalAuth = require("./optionalAuth");
const {
  PublicIntakeValidationError,
  validatePortfolioEditLogBody,
  validateProjectManagerContactBody,
} = require("../validation/publicIntake.validation");

const WINDOW_MS = 60 * 60 * 1000;

const editLogIpLimit = createRateLimiter({
  windowMs: WINDOW_MS,
  max: 120,
  name: "public_edit_log_ip",
  keyFn: clientIp,
});

const pmContactIpLimit = createRateLimiter({
  windowMs: WINDOW_MS,
  max: 20,
  name: "public_pm_contact_ip",
  keyFn: clientIp,
});

function intakeErrorResponse(res, err) {
  if (err instanceof PublicIntakeValidationError) {
    return res.status(400).json({ success: false, message: err.message });
  }
  return res.status(400).json({ success: false, message: "Invalid request" });
}

function makePublicHardeningMiddleware({ limiter, validate }) {
  return (req, res, next) => {
    if (!isPublicEditLogPmContactHardeningEnabled()) {
      return next();
    }
    return limiter(req, res, (limitErr) => {
      if (limitErr) return next(limitErr);
      try {
        req.body = validate(req.body, req);
        return next();
      } catch (err) {
        return intakeErrorResponse(res, err);
      }
    });
  };
}

function maybeOptionalAuthForEditLog(req, res, next) {
  if (!isPublicEditLogPmContactHardeningEnabled()) {
    return next();
  }
  return optionalAuth(req, res, next);
}

function attachAuthenticatedEditLogUserId(req, res, next) {
  if (!isPublicEditLogPmContactHardeningEnabled()) {
    return next();
  }
  if (req.user && req.user._id) {
    req.authenticatedEditLogUserId = String(req.user._id);
  }
  return next();
}

const publicPortfolioEditLog = makePublicHardeningMiddleware({
  limiter: editLogIpLimit,
  validate: (body) => validatePortfolioEditLogBody(body),
});

const legacyProjectManagerContact = makePublicHardeningMiddleware({
  limiter: pmContactIpLimit,
  validate: (body) => validateProjectManagerContactBody(body),
});

module.exports = {
  maybeOptionalAuthForEditLog,
  attachAuthenticatedEditLogUserId,
  publicPortfolioEditLog,
  legacyProjectManagerContact,
  editLogIpLimit,
  pmContactIpLimit,
};