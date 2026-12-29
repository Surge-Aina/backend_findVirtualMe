// routes/handyMan/handymanInquiryRoutes.js
const express = require("express");
const { createInquiry } = require("../controllers/handymanInquiryController");
const { createRateLimiter, clientIp } = require("../../../shared/middleware/rateLimit");
const { isPublicIntakeHardeningEnabled } = require("../../../shared/config/publicIntakeHardening");

const router = express.Router();

const handymanInquiryIpLimit = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  name: "handyman_inquiry_ip",
  keyFn: clientIp,
});

function handymanInquiryRateLimit(req, res, next) {
  if (!isPublicIntakeHardeningEnabled()) {
    return next();
  }
  return handymanInquiryIpLimit(req, res, next);
}

router.post("/", handymanInquiryRateLimit, createInquiry);
module.exports = router;
module.exports.handymanInquiryIpLimit = handymanInquiryIpLimit;
