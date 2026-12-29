const mongoose = require("mongoose");
const { Schema } = mongoose;

const SectionSchema = new Schema(
  {
    type: { type: String, required: true },
    order: { type: Number, required: true },
    visible: { type: Boolean, default: true },
    data: { type: Schema.Types.Mixed, default: {} },
  },
  { _id: true }
);

const portfolioSchema = new Schema(
  {
    owner: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    account: {
      type: Schema.Types.ObjectId,
      ref: "Account",
      index: true,
      sparse: true,
    },
    slug: {
      type: String,
      unique: true,
      sparse: true,
      lowercase: true,
      trim: true,
    },
    title: { type: String, default: "" },
    businessName: { type: String, default: "", trim: true },
    template: {
      type: String,
      required: true,
      index: true,
    },
    visibility: {
      type: String,
      enum: ["public", "private"],
      default: "private",
    },
    /** When true, the owner explicitly chose visibility; first publish must not override private. */
    visibilitySetByOwner: { type: Boolean, default: false },
    createdBy: {
      type: String,
      enum: ["user", "agent"],
      default: "user",
      index: true,
    },
    generationModel: { type: String, default: "" },
    generationVersion: { type: String, default: "" },
    generationPromptHash: { type: String, default: "" },
    themeId: { type: String, default: "" },
    themeTokens: { type: Schema.Types.Mixed, default: {} },
    layoutMode: {
      type: String,
      enum: ["auto", "singleSection", "stacked"],
      default: "auto",
    },
    hideBranding: { type: Boolean, default: false },
    pageBannerDefaults: { type: Schema.Types.Mixed, default: {} },
    navBrand: {
      mode: { type: String, enum: ["none", "icon", "initials"], default: "none" },
      iconKey: { type: String, default: "" },
      initialsText: { type: String, default: "", maxlength: 2 },
      initialsFill: { type: String, enum: ["color", "image"], default: "color" },
      initialsBgColor: { type: String, default: "#2563eb" },
      initialsBgImageUrl: { type: String, default: "" },
    },
    socialLinks: {
      github: { type: String, default: "" },
      linkedin: { type: String, default: "" },
      twitter: { type: String, default: "" },
      instagram: { type: String, default: "" },
      website: { type: String, default: "" },
      email: { type: String, default: "" },
    },
    /**
     * Owner-controlled toggles that affect what sub-users (portfolio
     * customers) are allowed to do from their My Account dashboard. Add new
     * permission flags here so they all live in one place.
     */
    subUserSettings: {
      // When false, sub-users cannot self-cancel a pending booking — they
      // must contact the owner. Default is false so cancellation is opt-in.
      allowBookingCancellation: { type: Boolean, default: false },
    },
    sections: [SectionSchema],
    /** Monotonic publish counter; 0 means never published via version history (legacy live doc). */
    publishedVersionNumber: { type: Number, default: 0 },
  },
  { timestamps: true }
);

portfolioSchema.index({ owner: 1, template: 1 });
portfolioSchema.index({ visibility: 1, template: 1 });

module.exports =
  mongoose.models.Portfolio ||
  mongoose.model("Portfolio", portfolioSchema, "portfolios_v2");
