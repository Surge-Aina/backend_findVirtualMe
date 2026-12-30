const PASSWORD_REGEX = /^(?=.*[A-Z])(?=.*[a-z])(?=.*\d)(?=.*[@$!%*?&]).{8,}$/;
const BUSINESS_GOAL = "grow-business";

function hasValidEmailShape(email) {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");
  if (at <= 0) return false;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (!local || !domain || domain.includes("@")) return false;
  return true;
}

function validationFailure(message) {
  return { ok: false, status: 400, body: { error: "validation_error", message } };
}

function requireTrimmedString(value, label) {
  if (typeof value !== "string") {
    return validationFailure(`${label} is required`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return validationFailure(`${label} is required`);
  }
  return { ok: true, value: trimmed };
}

function optionalTrimmedString(value) {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: "" };
  }
  if (typeof value !== "string") {
    return validationFailure("Invalid profile field type");
  }
  return { ok: true, value: value.trim() };
}

function validateAccountBlock(account) {
  if (account === undefined || account === null) {
    return { ok: true };
  }
  if (typeof account !== "object" || Array.isArray(account)) {
    return validationFailure("Invalid account data");
  }
  const fields = [
    ["firstName", "First name"],
    ["lastName", "Last name"],
    ["email", "Email"],
    ["password", "Password"],
  ];
  for (const [key, label] of fields) {
    const parsed = requireTrimmedString(account[key], label);
    if (!parsed.ok) return parsed;
  }
  const email = account.email.trim();
  if (!hasValidEmailShape(email)) {
    return validationFailure("Invalid email address");
  }
  if (!PASSWORD_REGEX.test(account.password)) {
    return validationFailure(
      "Password must be at least 8 characters and include uppercase, lowercase, number, and special character",
    );
  }
  return { ok: true };
}

function validateOnboardingAddUserPayload(reqBody) {
  if (!reqBody || typeof reqBody !== "object" || Array.isArray(reqBody)) {
    return validationFailure("Data not sent");
  }
  const { data } = reqBody;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return validationFailure("Data not sent");
  }

  const accountCheck = validateAccountBlock(data.account);
  if (!accountCheck.ok) return accountCheck;

  const userInfo = data.userInfo;
  if (!userInfo || typeof userInfo !== "object" || Array.isArray(userInfo)) {
    return validationFailure("userInfo is required");
  }

  const required = [
    ["firstName", "First name"],
    ["lastName", "Last name"],
    ["email", "Email"],
    ["password", "Password"],
    ["username", "Username"],
  ];
  const normalizedUser = {};
  for (const [key, label] of required) {
    const parsed = requireTrimmedString(userInfo[key], label);
    if (!parsed.ok) return parsed;
    normalizedUser[key] = parsed.value;
  }

  if (!hasValidEmailShape(normalizedUser.email)) {
    return validationFailure("Invalid email address");
  }
  if (!PASSWORD_REGEX.test(normalizedUser.password)) {
    return validationFailure(
      "Password must be at least 8 characters and include uppercase, lowercase, number, and special character",
    );
  }

  for (const key of ["phone", "location", "bio", "businessName", "tagline"]) {
    const parsed = optionalTrimmedString(userInfo[key]);
    if (!parsed.ok) return parsed;
    normalizedUser[key] = parsed.value;
  }

  const goal = typeof data.goal === "string" ? data.goal.trim() : "";
  if (data.goal !== undefined && data.goal !== null && typeof data.goal !== "string") {
    return validationFailure("Invalid goal");
  }
  if (goal === BUSINESS_GOAL) {
    if (!normalizedUser.businessName) {
      return validationFailure("Business name is required");
    }
    if (!normalizedUser.phone) {
      return validationFailure("Phone is required for your business profile");
    }
    if (!normalizedUser.location) {
      return validationFailure("Location is required");
    }
  }

  if (data.skills !== undefined) {
    if (!Array.isArray(data.skills)) {
      return validationFailure("skills must be an array");
    }
    for (const skill of data.skills) {
      if (typeof skill !== "string") {
        return validationFailure("skills must be strings");
      }
    }
  }
  if (data.industry !== undefined && data.industry !== null && typeof data.industry !== "string") {
    return validationFailure("Invalid industry");
  }
  if (
    data.experience !== undefined &&
    data.experience !== null &&
    typeof data.experience !== "string"
  ) {
    return validationFailure("Invalid experience");
  }

  return {
    ok: true,
    data: {
      userInfo: normalizedUser,
      goal: goal || data.goal,
      industry: typeof data.industry === "string" ? data.industry.trim() : data.industry,
      experience: typeof data.experience === "string" ? data.experience.trim() : data.experience,
      skills: data.skills,
      sessionId: data.sessionId ?? reqBody.sessionId,
    },
  };
}

module.exports = {
  validateOnboardingAddUserPayload,
  BUSINESS_GOAL,
};