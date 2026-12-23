const { buildExportZip } = require("../exportSite");
const { renderCss, LEGACY_EXPORT_CSS, NAV_EXPORT_CSS } = require("../renderCss");
const { renderHtml } = require("../renderHtml");
const { renderReadme } = require("../renderReadme");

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
    data: { practiceName: "Demo Clinic", tagline: "Synthetic" },
  },
  {
    type: "services",
    order: 1,
    visible: true,
    data: { sectionTitle: "Our services", items: [{ title: "Consult", description: "Help" }] },
  },
];

const envSnapshot = {
  export: process.env.FEATURE_CODE_EXPORT_ENABLED,
  theme: process.env.FEATURE_CODE_EXPORT_THEME_ENABLED,
  nav: process.env.FEATURE_CODE_EXPORT_NAV_ENABLED,
  robots: process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED,
};

function resetFlags() {
  delete process.env.FEATURE_CODE_EXPORT_ENABLED;
  delete process.env.FEATURE_CODE_EXPORT_THEME_ENABLED;
  delete process.env.FEATURE_CODE_EXPORT_NAV_ENABLED;
  delete process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED;
}

function baselineHtml() {
  return renderHtml({ title: "Parity", sections: sampleSections });
}

function baselineCss() {
  return renderCss();
}

function baselineReadme() {
  return renderReadme({ title: "Parity" });
}

describe("site-export nav anchors", () => {
  afterEach(() => {
    if (envSnapshot.export === undefined) delete process.env.FEATURE_CODE_EXPORT_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_ENABLED = envSnapshot.export;
    if (envSnapshot.theme === undefined) delete process.env.FEATURE_CODE_EXPORT_THEME_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_THEME_ENABLED = envSnapshot.theme;
    if (envSnapshot.nav === undefined) delete process.env.FEATURE_CODE_EXPORT_NAV_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_NAV_ENABLED = envSnapshot.nav;
    if (envSnapshot.robots === undefined) delete process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED = envSnapshot.robots;
  });

  describe("FEATURE_CODE_EXPORT_NAV_ENABLED=false", () => {
    beforeEach(() => resetFlags());

    it("keeps ZIP entries byte-identical with theme flag off", () => {
      const html = renderHtml({ title: "Parity", sections: sampleSections });
      const css = renderCss();
      const readme = renderReadme({ title: "Parity" });

      expect(html).toBe(baselineHtml());
      expect(css).toBe(baselineCss());
      expect(readme).toBe(baselineReadme());

      const zip = buildExportZip({
        title: "Parity",
        slug: "parity",
        sections: sampleSections,
      });
      expect(readZipFile(zip, "index.html")).toBe(baselineHtml());
      expect(readZipFile(zip, "styles.css")).toBe(baselineCss());
      expect(readZipFile(zip, "README.txt")).toBe(baselineReadme());
    });

    it("keeps ZIP entries byte-identical with theme flag on", () => {
      process.env.FEATURE_CODE_EXPORT_ENABLED = "true";
      process.env.FEATURE_CODE_EXPORT_THEME_ENABLED = "true";

      const html = renderHtml({
        title: "Parity",
        sections: sampleSections,
        themeId: "midnight",
      });
      const css = renderCss({
        themeId: "midnight",
        themeTokens: { page: "#000000" },
      });
      const readme = renderReadme({ title: "Parity" });

      expect(html).not.toContain("fvm-skip");
      expect(css).not.toContain(".fvm-nav");
      expect(html).toBe(
        renderHtml({ title: "Parity", sections: sampleSections, themeId: "midnight" })
      );
      expect(css).toBe(
        renderCss({ themeId: "midnight", themeTokens: { page: "#000000" } })
      );
      expect(readme).toBe(baselineReadme());

      const zip = buildExportZip({
        title: "Parity",
        slug: "parity",
        sections: sampleSections,
        themeId: "aurora",
        themeTokens: { page: "#111111" },
      });
      expect(readZipFile(zip, "index.html")).not.toContain("fvm-skip");
      expect(readZipFile(zip, "styles.css")).not.toContain(".fvm-skip");
      expect(readZipFile(zip, "README.txt")).toBe(baselineReadme());
    });
  });

  describe("FEATURE_CODE_EXPORT_NAV_ENABLED=true", () => {
    beforeEach(() => {
      resetFlags();
      process.env.FEATURE_CODE_EXPORT_ENABLED = "true";
      process.env.FEATURE_CODE_EXPORT_NAV_ENABLED = "true";
    });

    it("renders skip link, main id, nav links, and deterministic section ids", () => {
      const html = renderHtml({ title: "Nav Site", sections: sampleSections });
      expect(html.indexOf('<a class="fvm-skip" href="#main">')).toBeLessThan(html.indexOf("<main"));
      expect(html).toContain('<main id="main">');
      expect(html).toContain('id="section-1"');
      expect(html).toContain('id="section-2"');
      expect(html).toContain('<nav class="fvm-nav" aria-label="Page sections">');
      expect(html).toContain('href="#section-1">Demo Clinic</a>');
      expect(html).toContain('href="#section-2">Our services</a>');
    });

    it("escapes malicious section titles in nav labels", () => {
      const sections = [
        {
          type: "hero",
          order: 0,
          visible: true,
          data: {
            practiceName: '<script>alert("x")</script>',
            tagline: "ok",
          },
        },
      ];
      const html = renderHtml({ title: "Escape", sections });
      expect(html).not.toContain("<script>alert");
      expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
      expect(html).toContain(
        'href="#section-1">&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</a>'
      );
    });

    it("omits nav when there are zero visible body sections", () => {
      const html = renderHtml({
        title: "Empty",
        sections: [{ type: "seo", order: 0, visible: true, data: { title: "SEO only" } }],
      });
      expect(html).toContain('<a class="fvm-skip" href="#main">');
      expect(html).toContain('<main id="main">');
      expect(html).not.toContain('<nav class="fvm-nav"');
    });

    it("appends nav CSS including mobile and print rules", () => {
      const css = renderCss();
      expect(css).toContain(".fvm-skip");
      expect(css).toContain(".fvm-nav");
      expect(css).toContain("@media (max-width: 640px)");
      expect(css).toContain("@media print");
      expect(css.indexOf(LEGACY_EXPORT_CSS)).toBe(0);
      expect(css.slice(LEGACY_EXPORT_CSS.length)).toBe(NAV_EXPORT_CSS);
    });

    it("produces deterministic ZIP bytes for the same payload", () => {
      const payload = {
        title: "Stable",
        slug: "stable",
        sections: sampleSections,
      };
      const a = buildExportZip(payload);
      const b = buildExportZip(payload);
      expect(Buffer.compare(a, b)).toBe(0);
    });
  });
});