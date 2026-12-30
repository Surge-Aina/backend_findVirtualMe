function validationFailure(message) {
  return { ok: false, status: 400, body: { error: "validation_error", message } };
}

function requireNonEmptyString(value, label) {
  if (typeof value !== "string") {
    return validationFailure(`${label} is required`);
  }
  if (!value) {
    return validationFailure(`${label} is required`);
  }
  return { ok: true, value };
}

function requireTrimmedNonEmptyString(value, label) {
  if (typeof value !== "string") {
    return validationFailure(`${label} is required`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return validationFailure(`${label} is required`);
  }
  return { ok: true, value: trimmed };
}

function optionalStringOrNull(value) {
  if (value === undefined) {
    return { ok: true, omit: true };
  }
  if (value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return validationFailure("Invalid profile field type");
  }
  return { ok: true, value };
}

function validateSkills(skills) {
  if (skills === undefined) {
    return { ok: true, value: undefined };
  }
  if (skills === null) {
    return { ok: true, value: null };
  }
  if (!Array.isArray(skills)) {
    return validationFailure("skills must be an array");
  }
  for (const skill of skills) {
    if (typeof skill !== "string") {
      return validationFailure("skills must be strings");
    }
  }
  return { ok: true, value: skills };
}

function validateOnboardingAddUserPayload(reqBody) {
  if (!reqBody || typeof reqBody !== "object" || Array.isArray(reqBody)) {
    return validationFailure("Data not sent");
  }
  const { data } = reqBody;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return validationFailure("Data not sent");
  }

  if (data.account !== undefined && data.account !== null) {
    if (typeof data.account !== "object" || Array.isArray(data.account)) {
      return validationFailure("Invalid account data");
    }
  }

  const userInfo = data.userInfo;
  if (!userInfo || typeof userInfo !== "object" || Array.isArray(userInfo)) {
    return validationFailure("userInfo is required");
  }

  const emailParsed = requireTrimmedNonEmptyString(userInfo.email, "Email");
  if (!emailParsed.ok) return emailParsed;
  const usernameParsed = requireTrimmedNonEmptyString(userInfo.username, "Username");
  if (!usernameParsed.ok) return usernameParsed;

  if (typeof userInfo.password !== "string" || userInfo.password.length === 0) {
    return validationFailure("Password is required");
  }

  const normalizedUser = {
    email: emailParsed.value,
    username: usernameParsed.value,
    password: userInfo.password,
  };

  for (const key of ["firstName", "lastName", "phone", "location", "bio", "businessName", "tagline"]) {
    const parsed = optionalStringOrNull(userInfo[key]);
    if (!parsed.ok) return parsed;
    if (!parsed.omit) {
      normalizedUser[key] = parsed.value;
    }
  }

  const skillsCheck = validateSkills(data.skills);
  if (!skillsCheck.ok) return skillsCheck;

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
  if (data.goal !== undefined && data.goal !== null && typeof data.goal !== "string") {
    return validationFailure("Invalid goal");
  }

  return {
    ok: true,
    data: {
      userInfo: normalizedUser,
      goal: data.goal,
      industry: data.industry,
      experience: data.experience,
      skills: skillsCheck.value,
      sessionId: data.sessionId ?? reqBody.sessionId,
    },
  };
}

module.exports = {
  validateOnboardingAddUserPayload,
};