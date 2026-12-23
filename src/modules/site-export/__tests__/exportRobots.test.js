const { buildExportZip } = require("../exportSite");
const { legacyReadme, renderReadme } = require("../renderReadme");
const { renderHtml } = require("../renderHtml");
const { renderCss } = require("../renderCss");

const ROBOTS_TXT = "User-agent: *\nAllow: /\n";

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

function listZipEntryNames(buffer) {
  const names = [];
  let i = 0;
  while (i < buffer.length - 30) {
    if (buffer.readUInt32LE(i) === 0x04034b50) {
      const nameLen = buffer.readUInt16LE(i + 26);
      const compSize = buffer.readUInt32LE(i + 18);
      const name = buffer.toString("utf8", i + 30, i + 30 + nameLen);
      names.push(name);
      i = i + 30 + nameLen + compSize;
      continue;
    }
    i += 1;
  }
  return names.sort();
}

const sampleSections = [
  {
    type: "hero",
    order: 0,
    visible: true,
    data: { practiceName: "Demo Clinic", tagline: "Synthetic" },
  },
];

const payload = {
  title: "Parity",
  slug: "parity",
  sections: sampleSections,
};

const envSnapshot = {
  export: process.env.FEATURE_CODE_EXPORT_ENABLED,
  robots: process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED,
  nav: process.env.FEATURE_CODE_EXPORT_NAV_ENABLED,
  theme: process.env.FEATURE_CODE_EXPORT_THEME_ENABLED,
};

function resetFlags() {
  delete process.env.FEATURE_CODE_EXPORT_ENABLED;
  delete process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED;
  delete process.env.FEATURE_CODE_EXPORT_NAV_ENABLED;
  delete process.env.FEATURE_CODE_EXPORT_THEME_ENABLED;
}

function mainBaselineZip() {
  const html = renderHtml({ title: payload.title, sections: payload.sections });
  const css = renderCss();
  const readme = legacyReadme(payload.title);
  const { zipStore } = require("../zipStore");
  return zipStore([
    { name: "index.html", data: Buffer.from(html, "utf8") },
    { name: "styles.css", data: Buffer.from(css, "utf8") },
    { name: "README.txt", data: Buffer.from(readme, "utf8") },
  ]);
}

describe("site-export robots.txt", () => {
  afterEach(() => {
    if (envSnapshot.export === undefined) delete process.env.FEATURE_CODE_EXPORT_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_ENABLED = envSnapshot.export;
    if (envSnapshot.robots === undefined) delete process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED = envSnapshot.robots;
    if (envSnapshot.nav === undefined) delete process.env.FEATURE_CODE_EXPORT_NAV_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_NAV_ENABLED = envSnapshot.nav;
    if (envSnapshot.theme === undefined) delete process.env.FEATURE_CODE_EXPORT_THEME_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_THEME_ENABLED = envSnapshot.theme;
  });

  describe("FEATURE_CODE_EXPORT_ROBOTS_ENABLED=false", () => {
    beforeEach(() => resetFlags());

    it("keeps exactly three ZIP entries byte-identical to origin/main export", () => {
      const baseline = mainBaselineZip();
      const zip = buildExportZip(payload);

      expect(listZipEntryNames(zip)).toEqual(["README.txt", "index.html", "styles.css"]);
      expect(Buffer.compare(zip, baseline)).toBe(0);

      expect(readZipFile(zip, "index.html")).toBe(
        renderHtml({ title: payload.title, sections: payload.sections })
      );
      expect(readZipFile(zip, "styles.css")).toBe(renderCss());
      expect(readZipFile(zip, "README.txt")).toBe(legacyReadme(payload.title));
      expect(renderReadme({ title: payload.title })).toBe(legacyReadme(payload.title));
      expect(readZipFile(zip, "robots.txt")).toBeNull();
    });
  });

  describe("FEATURE_CODE_EXPORT_ROBOTS_ENABLED=true", () => {
    beforeEach(() => {
      resetFlags();
      process.env.FEATURE_CODE_EXPORT_ENABLED = "true";
      process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED = "true";
    });

    it("adds robots.txt and updates README with generic static-host wording", () => {
      const zip = buildExportZip(payload);
      expect(listZipEntryNames(zip)).toEqual([
        "README.txt",
        "index.html",
        "robots.txt",
        "styles.css",
      ]);

      expect(readZipFile(zip, "robots.txt")).toBe(ROBOTS_TXT);

      const readme = readZipFile(zip, "README.txt");
      expect(readme).toContain("robots.txt");
      expect(readme).not.toMatch(/S3|Netlify/i);
      expect(readme).toMatch(/Cloudflare Pages|Railway|static web host/i);
      expect(readme).toBe(renderReadme({ title: payload.title }));
    });

    it("produces deterministic ZIP bytes for the same payload", () => {
      const a = buildExportZip(payload);
      const b = buildExportZip(payload);
      expect(Buffer.compare(a, b)).toBe(0);
    });
  });
});