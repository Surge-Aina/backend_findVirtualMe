const { ALLOWED_THEMES } = require("../portfolios/agentPortfolioGenerator.service");
const { UNIFIED_SITE_TEMPLATES } = require("../portfolios/models/componentRegistry");
const { getBlockTypesForTemplate } = require("../portfolios/models/blockTypes");

const DEFAULT_THEME_ID = "aurora";

const TEMPLATE_LABELS = Object.freeze({
  healthcare: "Healthcare",
  handyman: "Handyman",
  projectManager: "Project Manager",
  dataScientist: "Data Scientist",
  agent: "Agent",
});

function listThemes() {
  return {
    defaultThemeId: DEFAULT_THEME_ID,
    themeIds: [...ALLOWED_THEMES],
  };
}

function listTemplates() {
  const templates = UNIFIED_SITE_TEMPLATES.map((id) => {
    const blocks = getBlockTypesForTemplate(id);
    return {
      id,
      label: TEMPLATE_LABELS[id] || id,
      defaultBlockTypes: blocks.map((b) => b.type),
      blockLabels: blocks.map((b) => ({ type: b.type, label: b.label })),
    };
  });
  return { templates };
}

module.exports = {
  DEFAULT_THEME_ID,
  listThemes,
  listTemplates,
};