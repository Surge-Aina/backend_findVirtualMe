/** When FEATURE_API_KEY_ATOMIC_ROTATION_ENABLED is exactly "true", API key rotation uses conditional claims. */
function isApiKeyAtomicRotationEnabled(env = process.env) {
  return env.FEATURE_API_KEY_ATOMIC_ROTATION_ENABLED === "true";
}

module.exports = {
  isApiKeyAtomicRotationEnabled,
};