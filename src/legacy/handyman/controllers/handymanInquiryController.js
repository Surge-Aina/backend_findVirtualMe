const HandymanInquiry = require('../models/handymanInquiryModel');
const HandymanTemplate = require('../models/HandymanTemplate');
const UnifiedPortfolio = require("../../../modules/portfolios/models/Portfolio");
const UserModel = require("../../../shared/models/User");
const nodemailer = require('nodemailer');
const { notifyLeadCaptured, notifyFormSubmitted } = require('../../../modules/public-api/lifecycleEvents');
const { consentContactFromBody } = require('../../../modules/public-api/leadConsent');
const { isValidObjectIdParam } = require('../../../shared/validation/objectIdParam');
const { isPublicIntakeHardeningEnabled } = require('../../../shared/config/publicIntakeHardening');
const {
  PublicIntakeValidationError,
  validateHandymanInquiryBody,
} = require('../../../shared/validation/publicIntake.validation');

function buildTransporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: false,
    auth: process.env.SMTP_USER ? {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS
    } : undefined
  });
}

const createInquiry = async (req, res) => {
  try {
    let templateId = req.body?.templateId;
    let portfolioId = req.body?.portfolioId;
    let name;
    let email;
    let phone;
    let message;
    let selectedServiceTitles;

    if (isPublicIntakeHardeningEnabled()) {
      try {
        const validated = validateHandymanInquiryBody(req.body);
        name = validated.name;
        email = validated.email;
        phone = validated.phone;
        message = validated.message;
        selectedServiceTitles = validated.selectedServiceTitles;
      } catch (err) {
        if (err instanceof PublicIntakeValidationError) {
          return res.status(400).json({ message: err.message });
        }
        throw err;
      }
    } else {
      ({
        templateId,
        portfolioId,
        name,
        email,
        phone,
        message,
        selectedServiceTitles = [],
      } = req.body);
    }

    let ownerEmail = null;
    let selectedPrices = [];
    let total = 0;
    let saveTemplateId = templateId || undefined;
    let savePortfolioId = portfolioId || undefined;

    if (portfolioId && !isValidObjectIdParam(String(portfolioId))) {
      return res.status(400).json({ message: 'Invalid portfolio identifier' });
    }
    if (templateId && !isValidObjectIdParam(String(templateId))) {
      return res.status(400).json({ message: 'Invalid template identifier' });
    }

    // ─── Unified v2 handyman portfolio (portfolios_v2) ───
    if (portfolioId) {
      const pf = await UnifiedPortfolio.findById(portfolioId).lean();
      if (!pf || pf.template !== 'handyman') {
        return res.status(400).json({ message: 'Invalid handyman portfolio' });
      }
      saveTemplateId = undefined;
      const owner = await UserModel.findById(pf.owner).lean();
      ownerEmail = owner?.email || null;

      const servicesSection = (pf.sections || []).find((s) => s.type === 'services');
      const svcItems = servicesSection?.data?.items || [];
      if (Array.isArray(selectedServiceTitles) && svcItems.length) {
        selectedPrices = selectedServiceTitles.map((title) => {
          const match = svcItems.find((s) => (s.title || s.name) === title);
          const p = Number(match?.price || 0);
          total += p;
          return p;
        });
      }
    } else if (templateId) {
      const tpl = await HandymanTemplate.findById(templateId).lean();
      ownerEmail = tpl?.contact?.email || null;
      if (!ownerEmail && tpl?.userId) {
        const owner = await UserModel.findById(tpl.userId).lean();
        ownerEmail = owner?.email || null;
      }

      // ✅ price lookup for each selected title
      if (Array.isArray(selectedServiceTitles) && Array.isArray(tpl?.services)) {
        selectedPrices = selectedServiceTitles.map(title => {
          const match = tpl.services.find(s => (s.title || s.name) === title);
          const p = Number(match?.price || 0);
          total += p;
          return p;
        });
      }
    }

    // Save inquiry with snapshot
    const consentContact = consentContactFromBody(req.body);
    const inquiry = await HandymanInquiry.create({
      templateId: saveTemplateId,
      portfolioId: savePortfolioId,
      name, email, phone, message,
      selectedServiceTitles,
      selectedServicePrices: selectedPrices,
      selectedServiceTotal: total,
      ...(consentContact === undefined ? {} : { consentContact }),
    });

    if (savePortfolioId) {
      const leadId = inquiry?._id ? inquiry._id.toString() : null;
      const consent = consentContact === undefined ? null : { contact: consentContact };
      notifyLeadCaptured({
        siteId: savePortfolioId,
        leadId,
        email,
        name,
        phone,
        consent,
        createdAt: inquiry?.createdAt,
      });
      notifyFormSubmitted({
        siteId: savePortfolioId,
        leadId,
        form: "handymanInquiry",
        email,
        name,
        phone,
        message,
        consent,
        submittedAt: inquiry?.createdAt,
      });
    }

    const transporter = buildTransporter();
    const from = process.env.SMTP_FROM || (process.env.SMTP_USER || 'no-reply@example.com');

    const servicesBlock =
      (selectedServiceTitles.length
        ? selectedServiceTitles
            .map((t, i) => `- ${t}${Number.isFinite(selectedPrices[i]) ? ` — $${selectedPrices[i]}` : ''}`)
            .join('\n')
        : '—');

    // Visitor email (includes prices + total)
    if (email && transporter) {
      await transporter.sendMail({
        from,
        to: email,
        subject: 'We received your request',
        text:
`Hi ${name || 'there'},

Thanks for contacting us! We’ve received your request and will get back to you shortly.

Summary you sent:
- Name: ${name || '—'}
- Phone: ${phone || '—'}
- Email: ${email}
- Services requested:
${servicesBlock}
- Estimated total (owner-set): ${selectedServiceTitles.length ? `$${total}` : '—'}
- Message: ${message || '—'}

Best,
Your Handyman Team`
      });
    }

    // Owner email (shows chosen services; totals included)
    if (ownerEmail && transporter) {
      await transporter.sendMail({
        from,
        to: ownerEmail,
        subject: 'New estimate request from your handyman site',
        text:
`You have a new inquiry.

Name: ${name || '—'}
Phone: ${phone || '—'}
Email: ${email || '—'}

Services requested:
${servicesBlock}

Total (sum of your set prices): ${selectedServiceTitles.length ? `$${total}` : '—'}

Message:
${message || '—'}

Portfolio ID: ${templateId || portfolioId || '—'}
Time: ${new Date().toISOString()}

— System notification`
      });
    }

    res.status(201).json({ message: 'Inquiry received successfully!' });
  } catch (error) {
    console.error('Inquiry create error:', error);
    res.status(500).json({ message: 'Server error while saving inquiry.' });
  }
};

module.exports = { createInquiry };
