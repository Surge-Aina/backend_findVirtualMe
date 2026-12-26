function stripInternalFields(doc) {
  if (!doc) return null;
  const plain = typeof doc.toObject === "function" ? doc.toObject() : { ...doc };
  return {
    name: plain.name,
    privacyPolicyText: plain.privacyPolicyText,
    termsOfServiceText: plain.termsOfServiceText,
  };
}

exports.toPublicPrivacyPayload = (doc) => {
  if (!doc) {
    return { source: "platform" };
  }
  const fields = stripInternalFields(doc);
  return {
    source: "custom",
    name: fields.name,
    privacyPolicyText: fields.privacyPolicyText,
  };
};

exports.toPublicTermsPayload = (doc) => {
  if (!doc) {
    return { source: "platform" };
  }
  const fields = stripInternalFields(doc);
  return {
    source: "custom",
    name: fields.name,
    termsOfServiceText: fields.termsOfServiceText,
  };
};