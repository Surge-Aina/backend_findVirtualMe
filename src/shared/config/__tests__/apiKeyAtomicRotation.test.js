const { isApiKeyAtomicRotationEnabled } = require("../apiKeyAtomicRotation");

describe("apiKeyAtomicRotation flag", () => {
  const key = "FEATURE_API_KEY_ATOMIC_ROTATION_ENABLED";

  it("is true only when FEATURE_API_KEY_ATOMIC_ROTATION_ENABLED is exactly true", () => {
    expect(isApiKeyAtomicRotationEnabled({ [key]: undefined })).toBe(false);
    expect(isApiKeyAtomicRotationEnabled({ [key]: "false" })).toBe(false);
    expect(isApiKeyAtomicRotationEnabled({ [key]: "TRUE" })).toBe(false);
    expect(isApiKeyAtomicRotationEnabled({ [key]: "true" })).toBe(true);
  });
});