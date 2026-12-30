const mongoose = require("mongoose");
const { normalizeDomain } = require("./utils/domainHelpers");
const { isByodVerifyRouteSyncEnabled } = require("../../../shared/config/byodVerifyRouteSync");

const DomainRouteSchema = new mongoose.Schema(
  {
    domain: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    portfolioId: {
      type: mongoose.Schema.Types.ObjectId,
    },

    portfolioType: {
      type: String,
      trim: true,
    },

    isActive: {
      type: Boolean,
      default: true,
    },

    notes: {
      type: String,
      trim: true,
      default: null,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Normalize domain
DomainRouteSchema.pre("save", function (next) {
  if (this.domain) {
    this.domain = this.domain.trim().toLowerCase().replace(/^www\./, "");
  }
  next();
});

// Indexes
DomainRouteSchema.index({ userId: 1 });
DomainRouteSchema.index({ portfolioId: 1 });
DomainRouteSchema.index({ isActive: 1 });

/**
 * Align DomainRoute routing state with a DNS verification outcome for the same user + hostname.
 */
DomainRouteSchema.statics.syncAfterDnsVerification = async function syncAfterDnsVerification({
  userId,
  domain,
  portfolioId,
  portfolioType,
  verified,
  preserveInactive = false,
}) {
  if (!isByodVerifyRouteSyncEnabled()) {
    return null;
  }

  const normalized = normalizeDomain(domain);
  if (!userId || !normalized) {
    return null;
  }

  const route = await this.findOne({ userId, domain: normalized });
  if (!route) {
    return null;
  }

  if (verified === true) {
    if (!preserveInactive) {
      route.isActive = true;
    }
    if (portfolioId && !route.portfolioId) {
      route.portfolioId = portfolioId;
      if (portfolioType) {
        route.portfolioType = portfolioType;
      }
    }
  } else {
    route.isActive = false;
  }

  route.updatedBy = userId;
  await route.save();
  return route;
};

const DomainRoute = mongoose.model("DomainRoute", DomainRouteSchema);

module.exports = DomainRoute;
module.exports.DomainRouteSchema = DomainRouteSchema;
