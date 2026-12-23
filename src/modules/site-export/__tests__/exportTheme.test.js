const { buildExportZip } = require("../exportSite");
const { renderCss, LEGACY_EXPORT_CSS } = require("../renderCss");
const { renderHtml } = require("../renderHtml");
const { validateCssColor, normalizeThemeTokenOverrides } = require("../themeColorValidation");
const { AGENT_THEME_PRESETS } = require("../agentThemePresets");

function readZipFile(buffer, filename) {
  let i = 0;
  while (i < buffer.length - 30) {
    if (buffer.readUInt32LE(i) === 0x04034b50) {
      const nameLen = buffer.readUInt16LE(i + 26);
      const compSize = buffer.readUInt32LE(i + 18);
      const name = buffer.toString("utf8", i + 30, i + 30 + nameLen);
      const dataStart = i + 30 + nameLen;
      if (name === filename) {
        return buffer.toString("utf8", dataStart, dataStart + compSize);
      }
      i = dataStart + compSize;
      continue;
    }
    i += 1;
  }
  return null;
}

const sampleSections = [
  {
    type: "hero",
    order: 0,
    visible: true,
    data: { practiceName: "Demo", tagline: "Synthetic" },
  },
];

const envSnapshot = {
  export: process.env.FEATURE_CODE_EXPORT_ENABLED,
  theme: process.env.FEATURE_CODE_EXPORT_THEME_ENABLED,
};

function resetThemeFlags() {
  delete process.env.FEATURE_CODE_EXPORT_ENABLED;
  delete process.env.FEATURE_CODE_EXPORT_THEME_ENABLED;
}

function baselineHtml() {
  return renderHtml({ title: "Parity", sections: sampleSections });
}

describe("site-export theme CSS", () => {
  afterEach(() => {
    if (envSnapshot.export === undefined) delete process.env.FEATURE_CODE_EXPORT_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_ENABLED = envSnapshot.export;
    if (envSnapshot.theme === undefined) delete process.env.FEATURE_CODE_EXPORT_THEME_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_THEME_ENABLED = envSnapshot.theme;
  });

  describe("themeColorValidation", () => {
    it.each([
      "#abc",
      "#aabbcc",
      "#aabbccdd",
      "rgb(0, 128, 255)",
      "rgba(10, 20, 30, 0.5)",
    ])("accepts %s", (color) => {
      expect(validateCssColor(color)).toBeTruthy();
    });

    it.each([
      'red; } body { background: url(https://evil.test) }',
      "#fff\n}",
      "expression(alert(1))",
      "var(--x)",
      '#fff"); background: red',
      "not-a-color",
    ])("rejects injection %s", (color) => {
      expect(validateCssColor(color)).toBeNull();
    });

    it("drops invalid theme token overrides", () => {
      const merged = normalizeThemeTokenOverrides({
        page: "#000000",
        text: "var(--leak)",
        accent: "rgb(255, 0, 0)",
        background: "javascript:alert(1)",
      });
      expect(merged).toEqual({
        page: "#000000",
        accent: "rgb(255, 0, 0)",
      });
    });
  });

  describe("FEATURE_CODE_EXPORT_THEME_ENABLED=false", () => {
    beforeEach(() => {
      resetThemeFlags();
    });

    it("keeps styles.css byte-identical to legacy when theme metadata is present", () => {
      const css = renderCss({
        themeId: "midnight",
        themeTokens: { page: "#000000" },
      });
      expect(css).toBe(LEGACY_EXPORT_CSS);
    });

    it("keeps index.html byte-identical when theme metadata is present", () => {
      const html = renderHtml({
        title: "Parity",
        sections: sampleSections,
        themeId: "midnight",
      });
      expect(html).toBe(baselineHtml());
    });

    it("ZIP export css/html match legacy with theme fields on payload", () => {
      const zip = buildExportZip({
        title: "Parity",
        slug: "parity",
        sections: sampleSections,
        themeId: "aurora",
        themeTokens: { page: "#111111" },
      });
      expect(readZipFile(zip, "styles.css")).toBe(LEGACY_EXPORT_CSS);
      expect(readZipFile(zip, "index.html")).toBe(baselineHtml());
    });
  });

  describe("FEATURE_CODE_EXPORT_THEME_ENABLED=true", () => {
    beforeEach(() => {
      resetThemeFlags();
      process.env.FEATURE_CODE_EXPORT_ENABLED = "true";
      process.env.FEATURE_CODE_EXPORT_THEME_ENABLED = "true";
    });

    it.each(["aurora", "midnight"])("emits dark page and light text for %s", (themeId) => {
      const css = renderCss({ themeId, themeTokens: {} });
      expect(css).toContain(":root {");
      expect(css).toContain(`--bg: ${AGENT_THEME_PRESETS[themeId].page};`);
      expect(css).toContain(`--text: ${AGENT_THEME_PRESETS[themeId].text};`);
      expect(css).toContain("color: var(--text);");
      expect(css).toContain("background: var(--bg);");
    });

    it("emits light vars for paper preset", () => {
      const css = renderCss({ themeId: "paper", themeTokens: {} });
      expect(css).toContain(`--bg: ${AGENT_THEME_PRESETS.paper.page};`);
      expect(css).toContain(`--text: ${AGENT_THEME_PRESETS.paper.text};`);
    });

    it("unknown themeId without valid tokens falls back to legacy CSS", () => {
      const css = renderCss({
        themeId: "evil; } body {}",
        themeTokens: { page: "var(--x)" },
      });
      expect(css).toBe(LEGACY_EXPORT_CSS);
    });

    it("merges only safe token overrides on unknown themeId", () => {
      const css = renderCss({
        themeId: "not-real",
        themeTokens: { page: "#eeeeee", text: "#222222" },
      });
      expect(css).toContain("--bg: #eeeeee;");
      expect(css).toContain("--text: #222222;");
    });

    it("adds data-theme only for allowlisted presets", () => {
      const html = renderHtml({
        title: "Themed",
        sections: sampleSections,
        themeId: "midnight",
      });
      expect(html).toContain('<html lang="en" data-theme="midnight">');
      const unsafe = renderHtml({
        title: "Themed",
        sections: sampleSections,
        themeId: 'rose"><script>alert(1)</script>',
      });
      expect(unsafe).not.toContain("data-theme=");
      expect(unsafe).not.toContain("<script>");
    });

    it("rejects CSS injection in themeTokens in ZIP export", () => {
      const zip = buildExportZip({
        title: "Safe",
        slug: "safe",
        sections: sampleSections,
        themeId: "aurora",
        themeTokens: {
          page: 'red; } body { background: url(https://evil.test) }',
          text: "#edf4ff",
        },
      });
      const css = readZipFile(zip, "styles.css");
      expect(css).toContain(`--bg: ${AGENT_THEME_PRESETS.aurora.page};`);
      expect(css).not.toContain("evil.test");
      expect(css).toContain(`--text: #edf4ff;`);
    });
  });
});