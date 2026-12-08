const { privacyPolicyService } = require("./privacyPolicy.service");
const { toPublicPrivacyPayload } = require("../legal/publicLegalPayload");
const { assertLegalWriteForPortfolios } = require("../legal/legalPortfolioAuth");

exports.getMyPrivacyPolicies = async (req, res) => {
  try {
    const policies = await privacyPolicyService.getByOwner(req.user.id);
    res.json(policies);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.getPrivacyPolicy = async (req, res) => {
  try {
    const policy = await privacyPolicyService.getById(req.params.id, req.user.id);
    if (!policy) {
      return res.status(404).json({ message: "Privacy policy not found" });
    }
    res.json(policy);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.getPublicPrivacyPolicyByPortfolio = async (req, res) => {
  try {
    const { portfolioId, type } = req.query;

    if (!portfolioId || !type) {
      return res
        .status(400)
        .json({ message: "Portfolio id and type are required" });
    }

    const policy = await privacyPolicyService.getPublicByPortfolio({
      id: portfolioId,
      type,
    });

    res.json(toPublicPrivacyPayload(policy));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.createPrivacyPolicy = async (req, res) => {
  try {
    const authCheck = await assertLegalWriteForPortfolios(req.user, req.body.portfolios);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ message: authCheck.error });
    }
    const created = await privacyPolicyService.create(req.body, req.user.id);
    res.status(201).json(created);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: err.message });
  }
};

exports.updatePrivacyPolicy = async (req, res) => {
  try {
    const existing = await privacyPolicyService.getById(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Privacy policy not found" });
    }
    const portfolios = req.body.portfolios ?? existing.portfolios;
    const authCheck = await assertLegalWriteForPortfolios(req.user, portfolios);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ message: authCheck.error });
    }
    const updated = await privacyPolicyService.update(
      req.params.id,
      req.user.id,
      req.body,
    );

    if (!updated) {
      return res.status(404).json({ message: "Privacy policy not found" });
    }

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: err.message });
  }
};

exports.deletePrivacyPolicy = async (req, res) => {
  try {
    const existing = await privacyPolicyService.getById(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Privacy policy not found" });
    }
    const authCheck = await assertLegalWriteForPortfolios(req.user, existing.portfolios);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ message: authCheck.error });
    }
    const deleted = await privacyPolicyService.remove(
      req.params.id,
      req.user.id,
    );

    if (!deleted) {
      return res.status(404).json({ message: "Privacy policy not found" });
    }

    res.json({ message: "Privacy policy deleted" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.upsertPrivacyPolicyByPortfolio = async (req, res) => {
  try {
    const { portfolioId, type, name, privacyPolicyText } = req.body;
    if (!portfolioId || !type || !privacyPolicyText?.trim()) {
      return res
        .status(400)
        .json({ message: "portfolioId, type, and privacyPolicyText are required" });
    }
    const authCheck = await assertLegalWriteForPortfolios(req.user, [
      { id: portfolioId, type },
    ]);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ message: authCheck.error });
    }
    const saved = await privacyPolicyService.upsertForPortfolio(
      { id: portfolioId, type },
      { name, privacyPolicyText: privacyPolicyText.trim() },
      req.user.id,
    );
    res.json(saved);
  } catch (err) {
    console.error(err);
    res.status(err.status || 400).json({ message: err.message });
  }
};

exports.clearPrivacyPolicyByPortfolio = async (req, res) => {
  try {
    const { portfolioId, type } = req.query;
    if (!portfolioId || !type) {
      return res.status(400).json({ message: "portfolioId and type are required" });
    }
    const authCheck = await assertLegalWriteForPortfolios(req.user, [
      { id: portfolioId, type },
    ]);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ message: authCheck.error });
    }
    const result = await privacyPolicyService.clearForPortfolio(
      { id: portfolioId, type },
      req.user.id,
    );
    res.json({ source: "platform", ...result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

