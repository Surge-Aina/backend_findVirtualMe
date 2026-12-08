const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  userKey: { type: String, unique: true, index: true },
  displayName: { type: String, default: "Default Display Name" },

  firstName: {
    type: String,
  },
  lastName: {
    type: String,
  },
  username: {
    type: String,
    required: true,
    unique: true,
    trim: true,
  },
  name: { type: String },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
  },
  googleId: { type: String, unique: true, sparse: true },
  authProvider: {
    type: String,
    enum: ["local", "google"],
    default: "local",
  },
  stripeCustomerId: {
    type: String,
  },
  stripeSubscriptionId: {
    type: String,
  },
  phone: {
    type: String,
  },
  phoneEnc: {
    type: String,
    select: false,
  },
  phoneLookupHash: {
    type: String,
    unique: true,
    sparse: true,
    index: true,
    select: false,
  },
  phoneLast4: {
    type: String,
  },
  phoneVerified: {
    type: Boolean,
    default: false,
  },
  phoneVerifiedAt: {
    type: Date,
  },
  location: {
    type: String,
  },
  password: {
    type: String,
    required: function () {
      // Only require password if authProvider is local, not for google or other providers
      return this.authProvider === "local";
    },
  },

  resetPasswordToken: {
    type: String,
    index: true, // optional but recommended for faster lookup
  },
  resetPasswordExpires: {
    type: Date,
  },
  bio: {
    type: String,
  },
  businessName: {
    type: String,
    trim: true,
  },
  tagline: {
    type: String,
    trim: true,
  },
  goal: {
    type: String,
  },
  industry: {
    type: String,
  },
  experienceLevel: {
    type: String,
  },
  skills: [{ type: String }],
  // Note: portfolio sub-users (a.k.a. customer accounts) are NOT main `User`
  // documents; they live in the `guestUser` collection. The previous
  // `"subUser"` enum value here was unused and has been removed to avoid
  // confusion with the actual sub-user system.
  role: {
    type: String,
    enum: ["admin", "customer", "user", "subUser"],
    default: "customer",
  },
  practiceId: {
    type: String,
    unique: true,
  },
  portfolios: [
    {
      portfolioId: { type: mongoose.Schema.Types.ObjectId, required: true },
      portfolioType: {
        type: String,
        required: true,
      },
      isPublic: { type: Boolean, default: false },
    },
  ],
  // Domain management
  domains: [
    {
      domain: { type: String, required: true },
      portfolioId: { type: String }, // Which portfolio this domain points to
      type: {
        type: String,
        enum: ["byod", "platform"], // Bring Your Own Domain vs Platform-owned
        default: "platform",
      },
      status: {
        type: String,
        enum: [
          "pending",
          "active",
          "expired",
          "suspended",
          "failed_registration",
          "manual_intervention_required",
        ],
        default: "pending",
      },
      failureReason: { type: String },
      paymentIntentId: { type: String }, // Stripe Payment Intent ID for tracking
      verificationRecords: { type: Array, default: [] }, // DNS verification records from Vercel
      hostingProvider: { type: String, enum: ["vercel", "cloudflare"] },
      dnsRecords: { type: Array, default: undefined },
      dnsInstructions: { type: Object, default: undefined },
      apexGuidance: { type: Object, default: undefined },
      registeredAt: { type: Date, default: Date.now },
      expiresAt: { type: Date },
      dnsConfigured: { type: Boolean, default: false },
      // Note: SSL is automatically handled by Vercel, no need to track
      autoRenew: { type: Boolean, default: true },
    },
  ],
  aiUsage: {
    agentEdits: {
      periodKey: { type: String, default: "" },
      used: { type: Number, default: 0 },
      lastUsedAt: { type: Date, default: null },
    },
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  updatedAt: { type: Date, default: () => new Date() },
  /** UI theme for the main app (light/dark). */
  appTheme: {
    type: String,
    enum: ["light", "dark"],
    default: "light",
  },
  lastLogin: {
    type: Date,
  },
  isActive: {
    type: Boolean,
    default: true,
  },
  isDemo: {
    type: Boolean,
    default: false,
    index: true,
  },
  comped: {
    type: Boolean,
    default: false,
    index: true,
  },
  compedPlan: {
    type: String,
    enum: ["basic", "pro", null],
    default: null,
  },
});
//remove password before sending back to front end
userSchema.set("toJSON", {
  transform: (doc, ret) => {
    delete ret.password;
    delete ret.passwordHash;
    delete ret.resetPasswordToken;
    delete ret.resetPasswordExpires;
    delete ret.resetCode;
    delete ret.phoneEnc;
    delete ret.phoneLookupHash;
    delete ret.stripeCustomerId;
    delete ret.stripeSubscriptionId;
    delete ret.googleId;
    delete ret.__v;
    if (Array.isArray(ret.domains)) {
      ret.domains = ret.domains.map((domain) => {
        if (!domain || typeof domain !== "object") return domain;
        const copy = { ...domain };
        delete copy.paymentIntentId;
        return copy;
      });
    }
    return ret;
  },
});

module.exports = mongoose.model("User", userSchema);
