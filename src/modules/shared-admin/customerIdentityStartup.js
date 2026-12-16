const {
  migrateCustomerIdentityNormalization,
  migrateCollidingStampedIdentities,
  ensureCustomerIdentityIndexes,
} = require("./customerIdentityNormalization");

function formatStartupError(err) {
  return {
    event: "shared_admin_customer_identity_normalization_failed",
    errorName: err?.name || "Error",
    ...(err?.code != null ? { errorCode: err.code } : {}),
  };
}

function startCustomerIdentityNormalization() {
  void migrateCustomerIdentityNormalization()
    .then(() => migrateCollidingStampedIdentities())
    .then(() => ensureCustomerIdentityIndexes())
    .catch((err) => {
      console.error(JSON.stringify(formatStartupError(err)));
    });
}

module.exports = {
  formatStartupError,
  startCustomerIdentityNormalization,
};