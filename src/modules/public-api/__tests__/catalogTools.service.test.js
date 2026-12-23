const { ALLOWED_THEMES } = require("../../portfolios/agentPortfolioGenerator.service");
const { UNIFIED_SITE_TEMPLATES } = require("../../portfolios/models/componentRegistry");
const {
  DEFAULT_THEME_ID,
  listThemes,
  listTemplates,
} = require("../catalogTools.service");

describe("catalogTools.service", () => {
  it("listThemes returns nine presets and default aurora", () => {
    const data = listThemes();
    expect(data.defaultThemeId).toBe(DEFAULT_THEME_ID);
    expect(data.themeIds).toHaveLength(9);
    expect(data.themeIds).toEqual([...ALLOWED_THEMES]);
    expect(JSON.stringify(data)).not.toMatch(/email|userId|owner/i);
  });

  it("listTemplates returns unified templates with labels and blocks", () => {
    const { templates } = listTemplates();
    expect(templates.map((t) => t.id).sort()).toEqual([...UNIFIED_SITE_TEMPLATES].sort());
    for (const row of templates) {
      expect(row.label).toBeTruthy();
      expect(Array.isArray(row.defaultBlockTypes)).toBe(true);
      expect(row.defaultBlockTypes.length).toBeGreaterThan(0);
    }
    expect(JSON.stringify(templates)).not.toMatch(/email|userId|owner/i);
  });
});