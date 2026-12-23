const express = require("express");
const { createRateLimiter, clientIp } = require("../../shared/middleware/rateLimit");
const { isContactFormHardeningEnabled } = require("../../shared/config/contactFormHardening");
const { submitContact } = require("./contactMeForm.controller");

const router = express.Router();

const contactFormIpLimit = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 20,
  name: "contact_form_ip",
  keyFn: clientIp,
});

function contactFormRateLimit(req, res, next) {
  if (!isContactFormHardeningEnabled()) {
    return next();
  }
  return contactFormIpLimit(req, res, next);
}

router.post("/", contactFormRateLimit, submitContact);
router.post("/contactMeForm", contactFormRateLimit, submitContact);

module.exports = router;
module.exports.contactFormIpLimit = contactFormIpLimit;