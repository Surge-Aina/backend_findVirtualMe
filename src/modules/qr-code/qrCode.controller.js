// qrCode.controller.js
const service = require("./qrCode.service");
const { isValidObjectIdParam } = require("../../shared/validation/objectIdParam");
const { isPublicBulkReadPrivacyEnabled } = require("../../shared/config/publicBulkReadPrivacy");
const {
  PublicBulkReadQueryError,
  assertOptionalQueryString,
  omitQrOwnerId,
  omitQrOwnerIdList,
  fetchPublicQrCodesLimited,
  fetchPublicQrCodeByPortfolio,
} = require("../../shared/publicBulkReadPrivacy");

exports.getOnePublicQrCode = async (req, res) => {
  try {
    if (!isValidObjectIdParam(req.params.id)) {
      return res.status(400).json({ message: "Invalid identifier" });
    }
    const qr = await service.getOnePublicQrCode(req.params.id);
    if (!qr) return res.status(404).json({ message: "QR code not found" });
    res.json(isPublicBulkReadPrivacyEnabled() ? omitQrOwnerId(qr) : qr);
  } catch (err) {
    console.error("getOnePublicQrCode error:", err);
    res.status(500).json({ message: "Failed to fetch QR code" });
  }
};

exports.getPublicQrCodes = async (req, res) => {
  try {
    if (!isPublicBulkReadPrivacyEnabled()) {
      const qrCodes = await service.getPublicQrCodes(req.query.ownerId);
      return res.json(qrCodes);
    }

    const ownerId = assertOptionalQueryString(req.query.ownerId);
    const qrCodes = await fetchPublicQrCodesLimited(ownerId);
    res.json(omitQrOwnerIdList(qrCodes));
  } catch (err) {
    console.error(err);
    if (err instanceof PublicBulkReadQueryError) {
      return res.status(400).json({ message: "Invalid request" });
    }
    if (isPublicBulkReadPrivacyEnabled()) {
      return res.status(500).json({ message: "Failed to fetch QR codes" });
    }
    res.status(500).json({ message: err.message });
  }
};

exports.getPublicQrCodesByPortfolio = async (req, res) => {
  try {
    let portfolioId = req.query.portfolioId;
    let type = req.query.type;
    if (!isPublicBulkReadPrivacyEnabled()) {
      console.log("+++++++++getPublicQrCodesByPortfolio called with portfolioId:", portfolioId, "type:", type);
      if (!portfolioId || !type) {
        return res.status(400).json({ message: "Portfolio id and type are required" });
      }
      if (!isValidObjectIdParam(String(portfolioId))) {
        return res.status(400).json({ message: "Invalid portfolio identifier" });
      }
      const qr = await service.getPublicQrCodesByPortfolio({ id: portfolioId, type });
      if (!qr) {
        return res.status(404).json({ message: "QR code not found" });
      }
      return res.json(qr);
    }

    portfolioId = assertOptionalQueryString(portfolioId);
    type = assertOptionalQueryString(type);
    if (!portfolioId || !type) {
      return res.status(400).json({ message: "Portfolio id and type are required" });
    }
    const qr = await fetchPublicQrCodeByPortfolio({ id: portfolioId, type });
    if (!qr) {
      return res.status(404).json({ message: "QR code not found" });
    }
    res.json(omitQrOwnerId(qr));
  } catch (err) {
    console.error("getPublicQrCodesByPortfolio error:", err);
    if (err instanceof PublicBulkReadQueryError) {
      return res.status(400).json({ message: "Invalid request" });
    }
    res.status(500).json({ message: "Failed to fetch QR code" });
  }
};

exports.getOneQrCode = async (req, res) => {
  try {
    const qr = await service.getOneQrCode(req.params.id, req.user.id);

    if (!qr) {
      return res.status(404).json({ message: "QR code not found" });
    }

    res.json(qr);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.createQrCode = async (req, res) => {
  try {
    const qr = await service.createQrCode(req.body, req.user.id);
    res.status(201).json(qr);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: err.message });
  }
};

exports.updateQrCode = async (req, res) => {
  try {
    const qr = await service.updateQrCode(req.params.id, req.user.id, req.body);
    if (!qr) {
      return res.status(404).json({ message: "QR code not found" });
    }
    res.json(qr);
  } catch (err) {
    console.error(err);
    res.status(400).json({ message: err.message });
  }
};

exports.deleteQrCode = async (req, res) => {
  try {
    const qr = await service.deleteQrCode(req.params.id, req.user.id);
    if (!qr) {
      return res.status(404).json({ message: "QR code not found" });
    }
    res.json({ message: "QR code deleted" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.toggleActiveQrCode = async (req, res) => {
  try { 
    const qr = await service.toggleActiveQrCode(req.params.id, req.user.id);
    if (!qr) {
      return res.status(404).json({ message: "QR code not found" });
    }
    res.json(qr);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

exports.getQrCodesByPortfolio = async (req, res) => {
  try {
    const { portfolioId, type } = req.query;
    if (!portfolioId || !type) {
      return res.status(400).json({ message: "Portfolio id and type are required" });
    }
    console.log("========getQrCodesByPortfolio called with portfolioId:", portfolioId, "type:", type, "ownerId:", req.user.id);
    const qrCodes = await service.getQrCodesbyPortfolio(req.user.id, portfolioId, type);
    res.json(qrCodes);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

