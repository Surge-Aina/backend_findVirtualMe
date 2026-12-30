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

    activationPendingVerification: {
      type: Boolean,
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
 * After BYOD DNS verify succeeds: enable route only when rename left a pending marker.
 * Never creates routes, changes portfolio attachment, or enables other owners/portfolios.
 */
DomainRouteSchema.statics.activateRouteAfterByodVerification = async function activateRouteAfterByodVerification({
  userId,
  domain,
  portfolioId,
}) {
  if (!isByodVerifyRouteSyncEnabled()) {
    return { outcome: "flag_off" };
  }

  const normalized = normalizeDomain(domain);
  if (!userId || !normalized || !portfolioId) {
    return { outcome: "skipped" };
  }

  const route = await this.findOne({
    userId,
    domain: normalized,
    portfolioId,
  });

  if (!route) {
    return { outcome: "no_route" };
  }

  if (route.activationPendingVerification !== true) {
    return { outcome: "not_pending" };
  }

  try {
    route.isActive = true;
    route.activationPendingVerification = undefined;
    route.updatedBy = userId;
    await route.save();
    return { outcome: "enabled", route };
  } catch (err) {
    return { outcome: "error", err };
  }
};

const DomainRoute = mongoose.model("DomainRoute", DomainRouteSchema);

module.exports = DomainRoute;
module.exports.DomainRouteSchema = DomainRouteSchema;
