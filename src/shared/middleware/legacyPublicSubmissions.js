const { createRateLimiter, clientIp } = require("./rateLimit");
const { isLegacyPublicSubmissionsHardeningEnabled } = require("../config/legacyPublicSubmissionsHardening");
const {
  PublicIntakeValidationError,
  validateDataScientistContactBody,
  validateDataScientistTestimonialBody,
  validateLegacyVendorReviewBody,
  validateLegacyVendorIdParam,
} = require("../validation/publicIntake.validation");

const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_HOUR = 20;

function intakeErrorResponse(res, err) {
  if (err instanceof PublicIntakeValidationError) {
    return res.status(400).json({ success: false, message: err.message });
  }
  return res.status(400).json({ success: false, message: "Invalid request" });
}

function makeLegacyMiddleware({ limiter, validate }) {
  return (req, res, next) => {
    if (!isLegacyPublicSubmissionsHardeningEnabled()) {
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

const dsContactIpLimit = createRateLimiter({
  windowMs: WINDOW_MS,
  max: MAX_PER_HOUR,
  name: "legacy_ds_contact_ip",
  keyFn: clientIp,
});

const dsTestimonialIpLimit = createRateLimiter({
  windowMs: WINDOW_MS,
  max: MAX_PER_HOUR,
  name: "legacy_ds_testimonial_ip",
  keyFn: clientIp,
});

const vendorReviewIpLimit = createRateLimiter({
  windowMs: WINDOW_MS,
  max: MAX_PER_HOUR,
  name: "legacy_vendor_review_ip",
  keyFn: clientIp,
});

const legacyDataScientistContact = makeLegacyMiddleware({
  limiter: dsContactIpLimit,
  validate: (body) => validateDataScientistContactBody(body),
});

const legacyDataScientistTestimonial = makeLegacyMiddleware({
  limiter: dsTestimonialIpLimit,
  validate: (body) => validateDataScientistTestimonialBody(body),
});

const legacyVendorReview = makeLegacyMiddleware({
  limiter: vendorReviewIpLimit,
  validate: (body, req) => {
    validateLegacyVendorIdParam(req.params.vendorId);
    return validateLegacyVendorReviewBody(body);
  },
});

module.exports = {
  legacyDataScientistContact,
  legacyDataScientistTestimonial,
  legacyVendorReview,
  dsContactIpLimit,
  dsTestimonialIpLimit,
  vendorReviewIpLimit,
};