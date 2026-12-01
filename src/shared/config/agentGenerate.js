function isAgentGeneratePlanGateEnabled() {
  return process.env.AGENT_GENERATE_PLAN_GATE === "true";
}

module.exports = {
  isAgentGeneratePlanGateEnabled,
};