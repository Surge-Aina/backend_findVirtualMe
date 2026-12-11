const { termsOfServiceService } = require("./termsOfService.service");
const { toPublicTermsPayload } = require("../legal/publicLegalPayload");
const { assertLegalWriteForPortfolios } = require("../legal/legalPortfolioAuth");

exports.getMyTermsOfService = async (req, res) => {
  try {
    const terms = await termsOfServiceService.getByOwner(req.user.id);
    res.json(terms);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.getTermsOfService = async (req, res) => {
  try {
    const terms = await termsOfServiceService.getById(req.params.id, req.user.id);
    if (!terms) {
      return res.status(404).json({ message: "Terms of service not found" });
    }
    res.json(terms);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.getPublicTermsByPortfolio = async (req, res) => {
  try {
    const { portfolioId, type } = req.query;

    if (!portfolioId || !type) {
      return res
        .status(400)
        .json({ message: "Portfolio id and type are required" });
    }

    const terms = await termsOfServiceService.getPublicByPortfolio({
      id: portfolioId,
      type,
    });

    res.json(toPublicTermsPayload(terms));
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.createTermsOfService = async (req, res) => {
  try {
    const authCheck = await assertLegalWriteForPortfolios(req.user, req.body.portfolios);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ message: authCheck.error });
    }
    const created = await termsOfServiceService.create(req.body, req.user.id);
    res.status(201).json(created);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: err.message });
  }
};

exports.updateTermsOfService = async (req, res) => {
  try {
    const existing = await termsOfServiceService.getById(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Terms of service not found" });
    }
    const portfolios = req.body.portfolios ?? existing.portfolios;
    const authCheck = await assertLegalWriteForPortfolios(req.user, portfolios);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ message: authCheck.error });
    }
    const updated = await termsOfServiceService.update(
      req.params.id,
      req.user.id,
      req.body,
    );

    if (!updated) {
      return res.status(404).json({ message: "Terms of service not found" });
    }

    res.json(updated);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: err.message });
  }
};

exports.deleteTermsOfService = async (req, res) => {
  try {
    const existing = await termsOfServiceService.getById(req.params.id, req.user.id);
    if (!existing) {
      return res.status(404).json({ message: "Terms of service not found" });
    }
    const authCheck = await assertLegalWriteForPortfolios(req.user, existing.portfolios);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ message: authCheck.error });
    }
    const deleted = await termsOfServiceService.remove(
      req.params.id,
      req.user.id,
    );

    if (!deleted) {
      return res.status(404).json({ message: "Terms of service not found" });
    }

    res.json({ message: "Terms of service deleted" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.upsertTermsByPortfolio = async (req, res) => {
  try {
    const { portfolioId, type, name, termsOfServiceText } = req.body;
    if (!portfolioId || !type || !termsOfServiceText?.trim()) {
      return res
        .status(400)
        .json({ message: "portfolioId, type, and termsOfServiceText are required" });
    }
    const authCheck = await assertLegalWriteForPortfolios(req.user, [
      { id: portfolioId, type },
    ]);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ message: authCheck.error });
    }
    const saved = await termsOfServiceService.upsertForPortfolio(
      { id: portfolioId, type },
      { name, termsOfServiceText: termsOfServiceText.trim() },
      req.user.id,
    );
    res.json(saved);
  } catch (err) {
    console.error(err);
    res.status(err.status || 400).json({ message: err.message });
  }
};

exports.clearTermsByPortfolio = async (req, res) => {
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
    const result = await termsOfServiceService.clearForPortfolio(
      { id: portfolioId, type },
      req.user.id,
    );
    res.json({ source: "platform", ...result });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};