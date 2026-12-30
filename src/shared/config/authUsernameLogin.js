/** When FEATURE_AUTH_USERNAME_LOGIN_ENABLED is exactly "true", login accepts username and signup validates input before writes. */
function isAuthUsernameLoginEnabled(env = process.env) {
  return env.FEATURE_AUTH_USERNAME_LOGIN_ENABLED === "true";
}

module.exports = {
  isAuthUsernameLoginEnabled,
};