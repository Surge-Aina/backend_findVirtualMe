const mongoose = require("mongoose");
const {
  isSensitivePublicDataKey,
  scrubPublicSectionData,
} = require("../publicDataScrub");

describe("publicDataScrub", () => {
  it("flags sensitive key names", () => {
    expect(isSensitivePublicDataKey("__v")).toBe(true);
    expect(isSensitivePublicDataKey("_internal")).toBe(true);
    expect(isSensitivePublicDataKey("ownerId")).toBe(true);
    expect(isSensitivePublicDataKey("OwnerEmail")).toBe(true);
    expect(isSensitivePublicDataKey("accessToken")).toBe(true);
    expect(isSensitivePublicDataKey("api_key")).toBe(true);
    expect(isSensitivePublicDataKey("clientSecret")).toBe(true);
    expect(isSensitivePublicDataKey("headline")).toBe(false);
  });

  it("scrubs nested structures", () => {
    const out = scrubPublicSectionData({
      title: "Public",
      owner: { ownerEmail: "x@y.test" },
      rows: [{ label: "A", credentialId: "c1", value: 1 }],
    });
    expect(out).toEqual({
      title: "Public",
      rows: [{ label: "A", value: 1 }],
    });
  });

  it("preserves Date and ObjectId values while scrubbing siblings", () => {
    const stamp = new Date("2026-06-01T12:00:00.000Z");
    const oid = new mongoose.Types.ObjectId("507f1f77bcf86cd799439099");
    const out = scrubPublicSectionData({
      publishedAt: stamp,
      sectionRef: oid,
      ownerToken: "secret-token",
    });
    expect(out.publishedAt).toBe(stamp);
    expect(out.sectionRef).toBe(oid);
    expect(out.ownerToken).toBeUndefined();
  });
});