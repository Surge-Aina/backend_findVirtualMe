const {
  toPublicPrivacyPayload,
  toPublicTermsPayload,
} = require("../publicLegalPayload");

describe("publicLegalPayload", () => {
  it("returns platform source when document is missing", () => {
    expect(toPublicPrivacyPayload(null)).toEqual({ source: "platform" });
    expect(toPublicTermsPayload(undefined)).toEqual({ source: "platform" });
  });

  it("returns custom fields without internal ids", () => {
    const privacy = toPublicPrivacyPayload({
      _id: "x",
      ownerId: "y",
      name: "Shop policy",
      privacyPolicyText: "We respect your privacy.",
    });
    expect(privacy).toEqual({
      source: "custom",
      name: "Shop policy",
      privacyPolicyText: "We respect your privacy.",
    });
  });
});