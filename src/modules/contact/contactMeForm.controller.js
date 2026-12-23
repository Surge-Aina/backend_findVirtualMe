// contactMeForm.service.js
// const ProjectManagerContact = require("../../models/projectManager/ProjectManagerContact");
// const Portfolio = require("../../models/projectManager/portfolioModel");
const { sendGenericContactEmails } = require("../../shared/services/emailService");
const contactMeFormDB = require("./contactMeForm.model");
const { notifyLeadCaptured, notifyFormSubmitted } = require("../public-api/lifecycleEvents");
const { consentContactFromBody } = require("../public-api/leadConsent");
const { resolveContactDeliveryTarget } = require("./contactOwnerResolution");
const { isContactFormHardeningEnabled } = require("../../shared/config/contactFormHardening");
const { isHoneypotTripped, silentlyAcceptSpam } = require("./leadFormSpam");
const {
  ContactFormValidationError,
  validatePublicContactFields,
} = require("./contactForm.validation");
const { errorDetailForLog, errorMessageForLog } = require("../../shared/logging/logSafeError");

exports.submitContact = async (req, res) => {
  try {
    if (isContactFormHardeningEnabled()) {
      if (isHoneypotTripped(req.body)) {
        return silentlyAcceptSpam(res);
      }
    }

    let name;
    let email;
    let message;

    if (isContactFormHardeningEnabled()) {
      try {
        ({ name, email, message } = validatePublicContactFields(req.body));
      } catch (err) {
        if (err instanceof ContactFormValidationError) {
          return res.status(400).json({
            success: false,
            message: err.message,
          });
        }
        throw err;
      }
    } else {
      ({ name, email, message } = req.body);

      if (!name || !email || !message) {
        return res.status(400).json({
          success: false,
          message: "Name, email, and message are required",
        });
      }
    }

    const delivery = await resolveContactDeliveryTarget(req.body);
    if (!delivery.ok) {
      return res.status(delivery.status).json({
        success: false,
        message: delivery.message,
      });
    }

    const { portfolioId, portfolioType, ownerEmail, ownerName } = delivery;

    const consentContact = consentContactFromBody(req.body);

    // Save contact to database
    const contact = await contactMeFormDB.create({
      portfolioId,
      portfolioType,
      ownerEmail,
      ownerName,
      name,
      email,
      message,
      status: "new",
      ...(consentContact === undefined ? {} : { consentContact }),
    });

    console.log("✅ Contact saved to database:", contact._id);
    const leadId = contact._id.toString();
    const consent = consentContact === undefined ? null : { contact: consentContact };
    notifyLeadCaptured({
      siteId: portfolioId,
      leadId,
      email,
      name,
      consent,
      createdAt: contact.createdAt,
    });
    notifyFormSubmitted({
      siteId: portfolioId,
      leadId,
      form: "contact",
      email,
      name,
      message,
      consent,
      submittedAt: contact.createdAt,
    });

    // Prepare form data for emails
    const formData = {
      name,
      email,
      message,
      portfolioType,
    };

    // Send emails (non-blocking)
    sendGenericContactEmails(formData, ownerEmail, ownerName)
      .then(() => {
        console.log("✅ Contact emails sent successfully");
      })
      .catch((error) => {
        console.error("❌ Error sending contact emails:", errorMessageForLog(error));
        // Don't fail the request if emails fail
      });

    // Respond immediately
    console.log("✅ Sending success response to frontend");
    res.status(201).json({
      success: true,
      message: "Contact message sent successfully",
    });
  } catch (error) {
    console.error("❌ Error submitting contact form:", errorDetailForLog(error));
    res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};