const Portfolio = require("../models/portfolioModel");
const pdfParse = require("pdf-parse");
const { generatePortfolioJSON, generateMatchSummary } = require("../../../shared/services/openAiService");
const { uploadToS3, deleteFromS3 } = require("../../../shared/services/s3Service");
const User = require("../../../shared/models/User");
const { onboardingSessionId } = require("../onboardingSession");
const { parseResumeLocally, sanitizePortfolio } = require("../parseResumeLocally");
const { isValidObjectIdParam } = require("../../../shared/validation/objectIdParam");
const { errorDetailForLogExtended } = require("../../../shared/logging/logSafeError");

const ONBOARDING_EMAIL_DOMAIN = "onboarding.invalid";
const MAX_JOB_TEXT = 20000;
const MAX_RESUME_JSON = 100000;

function onboardingEmail(sessionId) {
  return `onboarding+${String(sessionId).toLowerCase()}@${ONBOARDING_EMAIL_DOMAIN}`;
}

function validSessionId(value) {
  return onboardingSessionId(value);
}

function isPdfBuffer(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 5 && buffer.subarray(0, 5).toString("utf8") === "%PDF-";
}

function upstreamErrorCode(err) {
  const candidates = [
    err && err.code,
    err && err.error && err.error.code,
    err && err.status,
    err && err.statusCode,
    err && err.name,
  ];
  for (const value of candidates) {
    if (value == null || value === "") continue;
    const cleaned = String(value).replace(/[^A-Za-z0-9_.:-]/g, "").slice(0, 64);
    if (cleaned) return cleaned;
  }
  return "unknown";
}

function errorClass(err) {
  const name = String((err && err.name) || "Error").replace(/[^A-Za-z0-9_]/g, "").slice(0, 80) || "Error";
  const rawCode = err && (err.code != null && err.code !== "" ? err.code : err.codeName);
  if (rawCode == null || rawCode === "") return name;
  const code = String(rawCode).replace(/[^A-Za-z0-9_]/g, "").slice(0, 40);
  return code ? `${name}:${code}` : name;
}

function parseAiPayload(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  let text = String(value || "").trim();
  if (text.startsWith("```")) {
    text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  }
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    const err = new Error("invalid ai payload");
    err.code = "invalid_ai_payload";
    throw err;
  }
  return parsed;
}

async function portfolioFromResume(text, email) {
  try {
    const jsonPortfolio = await generatePortfolioJSON(text, email);
    return { fields: sanitizePortfolio(parseAiPayload(jsonPortfolio)), aiParsed: true };
  } catch (err) {
    console.error("portfolio_ai_unavailable", upstreamErrorCode(err));
    try {
      return { fields: sanitizePortfolio(parseResumeLocally(text)), aiParsed: false };
    } catch (fallbackErr) {
      console.error("portfolio_local_parse_failed", errorClass(fallbackErr));
      return null;
    }
  }
}

function isOnboardingDraft(doc) {
  if (!doc || doc.userId) return false;
  return String(doc.email || "").toLowerCase().endsWith(`@${ONBOARDING_EMAIL_DOMAIN}`);
}

function publicPortfolio(doc) {
  const plain = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  delete plain.sessionId;
  delete plain.resumeKey;
  delete plain.profileImageKey;
  return plain;
}

function callerCanEditPortfolio(portfolio, user) {
  if (!user) return false;
  if (user.role === "admin") return true;
  const actorEmail = String(user.email || "").trim().toLowerCase();
  const ownerEmail = String(portfolio.email || "").trim().toLowerCase();
  if (actorEmail && actorEmail === ownerEmail) return true;
  if (portfolio.userId && (user._id || user.id) && String(portfolio.userId) === String(user._id || user.id)) {
    return true;
  }
  return false;
}

function plainPortfolioUpdate(portfolio, { admin }) {
  const source = portfolio && typeof portfolio === "object" ? portfolio : {};
  const updates = {};
  for (const [key, value] of Object.entries(source)) {
    if (key.startsWith("$") || key === "_id" || key === "id") continue;
    updates[key] = value;
  }
  delete updates.sessionId;
  delete updates.resumeKey;
  delete updates.profileImageKey;
  if (!admin) {
    delete updates.email;
    delete updates.userId;
  }
  return updates;
}

exports.getPortfolioByEmail = async(req, res) => {
    const email = req.params.email;
    try {
        const portfolio = await Portfolio.findOne({ email });
        if (!portfolio) {
            res.status(404).json({ message: "portfolio not found" });
            return;
        }
        res.status(200).json(portfolio);
    } catch (error) {
        console.log("error getting portfolio: ", error);
        res.status(500).json({ message: "error getting portfolio" });
    }
};
exports.getAllPortfoliosByEmail = async(req, res) => {
    const email = req.params.email;
    try {
        const portfolios = await Portfolio.find({ email });
        if (portfolios.length === 0) {
            res.status(404).json({ message: "portfolios not found" });
            return;
        }
        res.status(200).json(portfolios);
    } catch (error) {
        console.log("error getting portfolio: ", error);
        res.status(500).json({ message: "error getting portfolio" });
    }
};

exports.getAllPortfolios = async(req, res) => {
    try {
        const portfolios = await Portfolio.find({});
        if (portfolios.length === 0) {
            return res.status(404).json({ message: "No portfolios found" });
        }
        res.status(200).json(portfolios);
    } catch (error) {
        console.error("Error getting portfolios:", errorDetailForLogExtended(error));
        res.status(500).json({ message: "Error getting portfolios" });
    }
};

exports.getPortfolioById = async(req, res) => {
    const id = req.params.id;
    console.log("id", id, typeof id);
    if (!isValidObjectIdParam(id)) {
        return res.status(404).json({ message: "portfolio not found" });
    }
    try {
        const portfolio = await Portfolio.findById(id);
        if (!portfolio) {
            res.status(404).json({ message: "portfolio not found" });
            return;
        }
        res.status(200).json(publicPortfolio(portfolio));
    } catch (error) {
        console.log("error getting portfolio: ", error);
        res.status(500).json({ message: "error getting portfolio" });
    }
};

exports.addPortfolio = async(req, res) => {
    const { portfolio } = req.body; //User object will be sent from the front end

    try {
        if (!portfolio) {
            return res.status(400).json({ message: "portfolio needed" });
        }

        const actorEmail = req.user?.email;
        const formattedPortfolio = {
            name: `${portfolio.firstName} ${portfolio.lastName}`,
            title: portfolio.industry,
            email: actorEmail || portfolio.email,
            phone: portfolio.phone,
            location: portfolio.location,
            summary: `Goal: ${portfolio.goal}\n
                      Skills: 
                      ${portfolio.skills.join("\n")}`,
        };
        if (req.user?._id) formattedPortfolio.userId = req.user._id;

        const newPortfolio = new Portfolio(formattedPortfolio);
        await newPortfolio.save();
        res.status(201).json(newPortfolio);
    } catch (error) {
        console.error("error adding portfolio", errorDetailForLogExtended(error));
        res.status(500).json({ message: "error adding portfolio" });
    }
};

exports.addPDF = async(req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: "No PDF file uploaded" });
    }
    if (!isPdfBuffer(req.file.buffer)) {
        return res.status(400).json({ error: "Only PDF files are allowed" });
    }

    const actor = req.user && (req.user.email || req.user._id) ? req.user : null;
    const sessionId = validSessionId(req.body?.sessionId);
    if (!actor && !sessionId) {
        return res.status(401).json({ error: "A valid onboarding sessionId is required" });
    }

    let existing = null;
    let email;
    let userId = null;
    let storedSessionId = null;

    try {
        if (actor) {
            email = String(actor.email || "").trim().toLowerCase();
            userId = actor._id || actor.id || null;
            if (userId) existing = await Portfolio.findOne({ userId });
            if (!existing && email) existing = await Portfolio.findOne({ email });
            if (!existing && sessionId) {
                const draft = await Portfolio.findOne({ sessionId });
                if (draft && isOnboardingDraft(draft)) existing = draft;
                else if (draft) {
                    return res.status(403).json({ error: "Cannot overwrite another user's resume" });
                }
            }
        } else {
            email = onboardingEmail(sessionId);
            storedSessionId = sessionId;
            existing = await Portfolio.findOne({ sessionId });
            if (existing && !isOnboardingDraft(existing)) {
                return res.status(403).json({ error: "Cannot overwrite another user's resume" });
            }
            if (req.body?.email) {
                const claimed = await User.findOne({
                    email: String(req.body.email).trim().toLowerCase(),
                }).select("_id");
                if (claimed && existing && String(existing.email).toLowerCase() === String(req.body.email).trim().toLowerCase()) {
                    return res.status(403).json({ error: "Cannot overwrite another user's resume" });
                }
            }
        }
    } catch (err) {
        console.error("portfolio_upload_lookup", errorClass(err));
        return res.status(500).json({ error: "Failed to save portfolio" });
    }

    let text = "";
    try {
        const data = await pdfParse(req.file.buffer);
        text = String(data && data.text || "");
    } catch (err) {
        console.error("portfolio_pdf_invalid", errorClass(err));
        return res.status(400).json({ error: "Invalid PDF" });
    }
    if (text.length > MAX_RESUME_JSON) {
        return res.status(400).json({ error: "PDF text is too large" });
    }

    const drafted = await portfolioFromResume(text, email);
    if (!drafted) {
        return res.status(503).json({ error: "AI parsing is temporarily unavailable" });
    }

    const portfolioObj = drafted.fields;
    portfolioObj.aiParsed = drafted.aiParsed;
    portfolioObj.email = email;
    portfolioObj.sessionId = storedSessionId;
    if (userId) portfolioObj.userId = userId;

    try {
        let saved;
        if (existing) {
            existing.set(portfolioObj);
            saved = await existing.save();
        } else {
            saved = await new Portfolio(portfolioObj).save();
        }
        return res.status(drafted.aiParsed ? 201 : 200).json(saved);
    } catch (err) {
        console.error("portfolio_upload_save", errorClass(err));
        if (!drafted.aiParsed) {
            return res.status(503).json({ error: "AI parsing is temporarily unavailable" });
        }
        return res.status(500).json({ error: "Failed to save portfolio" });
    }
};

    exports.editPortfolioByEmail = async (req, res) => {
    const actor = req.user || {};
    const actorEmail = String(actor.email || "").trim();
    const admin = actor.role === "admin";
    const incoming = req.body.portfolio && typeof req.body.portfolio === "object"
      ? req.body.portfolio
      : {};
    const id = incoming._id || incoming.id;
    const updates = plainPortfolioUpdate(incoming, { admin });

    try {
        let filter;
        if (id) {
            const existing = await Portfolio.findById(id);
            if (!existing) {
                return res.status(404).json({ message: "item not found" });
            }
            if (!callerCanEditPortfolio(existing, actor)) {
                return res.status(403).json({ message: "Forbidden" });
            }
            filter = { _id: existing._id };
        } else {
            if (!actorEmail) {
                return res.status(401).json({ message: "Unauthorized" });
            }
            filter = { email: actorEmail };
        }

        const updatedPortfolio = await Portfolio.findOneAndUpdate(
        filter,
        { $set: updates },
        { new: true } // return updated document
        );

        if (!updatedPortfolio) {
        return res.status(404).json({ message: "item not found" });
        }

        res.json(updatedPortfolio);
    } catch (error) {
        console.log("could not edit item", error);
        res.status(500).json({ message: "could not edit item" });
    }
    };


exports.deletePortfolioByEmail = async(req, res) => {
    const email = (req.query.email || "").toString().trim();
    const actor = req.user || {};
    const actorEmail = (actor.email || "").toString().trim();
    const isAdmin = actor.role === "admin";
    if (!actorEmail && !isAdmin) {
        return res.status(401).json({ message: "Unauthorized" });
    }
    if (!isAdmin && email.toLowerCase() !== actorEmail.toLowerCase()) {
        return res.status(403).json({ message: "Forbidden" });
    }
    try {
        const deletedItem = await Portfolio.findOneAndDelete({ email });
        if (!deletedItem) {
            res.status(404).json({ message: "item not found" });
            return;
        }
        res.status(200).json({ message: "item deleted successfully!" });
    } catch (error) {
        console.log("error deleting portfolio: ", error);
        res.status(500).json({ message: "error deleting portfolio" });
    }
};

exports.aiSummary = async(req, res) => {
    const { resumeJSON, jobText } = req.body;
    if (!resumeJSON || !jobText) return res.status(400).json({ error: "Missing input" });
    const jobSize = typeof jobText === "string" ? jobText.length : JSON.stringify(jobText).length;
    const resumeSize = typeof resumeJSON === "string" ? resumeJSON.length : JSON.stringify(resumeJSON).length;
    if (jobSize > MAX_JOB_TEXT || resumeSize > MAX_RESUME_JSON) {
        return res.status(400).json({ error: "Input is too large" });
    }

    try {
        const summary = await generateMatchSummary(resumeJSON, jobText);
        res.json({ summary });
    } catch (err) {
        console.error("portfolio_ai_summary_unavailable", upstreamErrorCode(err));
        res.status(503).json({ error: "AI summary is temporarily unavailable" });
    }
};

// Upload / update profile image for a portfolio
exports.uploadProfileImage = async (req, res) => {
    try {
        const { id } = req.params;

        if (!req.file) {
        return res.status(400).json({ message: "No image file uploaded" });
        }

        const portfolio = await Portfolio.findById(id);
        if (!portfolio) {
        return res.status(404).json({ message: "Portfolio not found" });
        }
        if (!callerCanEditPortfolio(portfolio, req.user)) {
        return res.status(403).json({ message: "Forbidden" });
        }

        // If there was a previous image stored, try to delete it from S3
        if (portfolio.profileImageKey) {
        try {
            await deleteFromS3(portfolio.profileImageKey);
        } catch (err) {
            console.error("Error deleting old profile image from S3:", err.message);
            // don't fail the request if delete fails
        }
        }

        // Upload new file to S3
        const { url, key } = await uploadToS3(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
        `Ports/ProjectManager/${id}`  // S3 prefix/folder
        );

        // Save S3 info on portfolio
        portfolio.profileImage = url;
        portfolio.profileImageKey = key;
        await portfolio.save();

        return res.status(200).json({
        message: "Profile image uploaded successfully",
        profileImage: url,
        profileImageKey: key,
        portfolio,
        });
    } catch (error) {
        console.error("Error uploading profile image:", errorDetailForLogExtended(error));
        return res.status(500).json({ message: "Error uploading profile image" });
    }
};

// Upload or update resume PDF for a portfolio
exports.uploadResume = async (req, res) => {
    try {
        const { id } = req.params;

        if (!req.file) {
        return res.status(400).json({ message: "No resume file uploaded" });
        }

        const portfolio = await Portfolio.findById(id);
        if (!portfolio) {
        return res.status(404).json({ message: "Portfolio not found" });
        }
        if (!callerCanEditPortfolio(portfolio, req.user)) {
        return res.status(403).json({ message: "Forbidden" });
        }

        // If an old resume exists, try to delete it
        if (portfolio.resumeKey) {
        try {
            await deleteFromS3(portfolio.resumeKey);
        } catch (err) {
            console.error("Error deleting old resume from S3:", err.message);
            // don't fail the whole request if delete fails
        }
        }

        // Upload new resume to S3 (into Ports/... with capital P)
        const { url, key } = await uploadToS3(
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype,
        `Ports/ProjectManager/${id}/resumes`
        );

        portfolio.resumeUrl = url;
        portfolio.resumeKey = key;
        await portfolio.save();

        return res.status(200).json({
        message: "Resume uploaded successfully",
        resumeUrl: url,
        resumeKey: key,
        portfolio,
        });
    } catch (error) {
        console.error("Error uploading resume:", errorDetailForLogExtended(error));
        return res.status(500).json({ message: "Error uploading resume" });
    }
};

