const QrCode = require("../modules/qr-code/qrCode.model");
const { isValidObjectIdParam } = require("./validation/objectIdParam");

const HANDYMAN_LIST_CAP = 100;
const QR_PUBLIC_LIST_CAP = 100;

class PublicBulkReadQueryError extends Error {
  constructor() {
    super("Invalid request");
    this.status = 400;
  }
}

function assertOptionalQueryString(value) {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    throw new PublicBulkReadQueryError();
  }
  return value;
}

function isHandymanListAdmin(user) {
  if (!user) return false;
  if (user.kind === "super_admin") return true;
  return user.role === "admin";
}

function handymanAuthUserId(user) {
  if (!user) return null;
  return String(user.userId || user.id || user._id || "");
}

function omitHandymanUserIdFromDoc(doc) {
  const plain =
    doc && typeof doc.toObject === "function"
      ? doc.toObject()
      : { ...doc };
  delete plain.userId;
  return plain;
}

function omitQrOwnerId(doc) {
  const plain =
    doc && typeof doc.toObject === "function"
      ? doc.toObject()
      : { ...doc };
  delete plain.ownerId;
  return plain;
}

function omitQrOwnerIdList(docs) {
  return (Array.isArray(docs) ? docs : []).map(omitQrOwnerId);
}

async function fetchPublicQrCodesLimited(ownerId) {
  const filter = { active: true };
  if (ownerId) {
    if (!isValidObjectIdParam(ownerId)) {
      throw new PublicBulkReadQueryError();
    }
    filter.ownerId = ownerId;
  }
  return QrCode.find(filter).sort({ createdAt: -1 }).limit(QR_PUBLIC_LIST_CAP);
}

async function fetchPublicQrCodeByPortfolio({ id, type }) {
  if (!isValidObjectIdParam(String(id))) {
    throw new PublicBulkReadQueryError();
  }
  return QrCode.findOne({
    active: true,
    "portfolio.id": id,
    "portfolio.type": type,
  });
}

module.exports = {
  HANDYMAN_LIST_CAP,
  PublicBulkReadQueryError,
  assertOptionalQueryString,
  isHandymanListAdmin,
  handymanAuthUserId,
  omitHandymanUserIdFromDoc,
  omitQrOwnerId,
  omitQrOwnerIdList,
  fetchPublicQrCodesLimited,
  fetchPublicQrCodeByPortfolio,
};