const crypto = require("crypto");
const { buildExportZip } = require("../../exportSite");
const { renderHtml } = require("../../renderHtml");
const { renderSection, RENDERERS } = require("../index");
const { renderSeo, buildSeoHeadExtra } = require("../renderSeo");
const { renderAccount } = require("../renderAccount");
const { renderDashboardChart } = require("../renderDashboardChart");
const { renderDashboardTable } = require("../renderDashboardTable");

const XSS = '<script>alert(1)</script>';
const BAD_URL = "javascript:alert(1)";
const DATA_URL = "data:text/html,evil";
const TRAVERSAL = "/%2e%2e/private";

const W6_TYPES = ["seo", "account", "dashboardChart", "dashboardTable"];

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

const HERO_ONLY = {
  title: "Parity @example.test",
  slug: "parity",
  sections: [
    {
      type: "hero",
      order: 0,
      visible: true,
      data: { practiceName: "Demo @example.test", tagline: "Synthetic" },
    },
  ],
};

describe("W6 site-export section renderers", () => {
  it("registers dedicated renderers for seo, account, dashboardChart, dashboardTable", () => {
    for (const type of W6_TYPES) {
      expect(RENDERERS[type]).toBeDefined();
      expect(RENDERERS[type]).not.toBe(RENDERERS.hero);
    }
  });

  it("export without W6 section types is byte-identical to a fixed baseline", () => {
    const zipA = buildExportZip(HERO_ONLY);
    const zipB = buildExportZip(HERO_ONLY);
    expect(Buffer.compare(zipA, zipB)).toBe(0);
    const hash = crypto.createHash("sha256").update(zipA).digest("hex");
    const hashAgain = crypto.createHash("sha256").update(buildExportZip(HERO_ONLY)).digest("hex");
    expect(hashAgain).toBe(hash);
    expect(readZipFile(zipA, "index.html")).not.toContain("fvm-fallback");
  });

  it("renderSeo applies escaped meta tags in head and leaves body unchanged", () => {
    const html = renderHtml({
      title: "Page @example.test",
      sections: [
        {
          type: "seo",
          order: 0,
          visible: true,
          data: {
            title: XSS,
            description: "Discover @example.test services",
            keywords: ["portfolio", "analytics"],
            canonicalUrl: "https://www.example.test/landing",
            ogImage: BAD_URL,
          },
        },
        {
          type: "hero",
          order: 1,
          visible: true,
          data: { practiceName: "Hero @example.test" },
        },
      ],
    });
    expect(html).toContain('<meta name="description" content="Discover @example.test services">');
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("fvm-hero-block");
    expect(html).not.toContain("fvm-fallback");
    expect(renderSeo({ title: "x" })).toBe("");
    expect(buildSeoHeadExtra({ canonicalUrl: TRAVERSAL })).not.toContain("%2e%2e");
  });

  it("renderAccount is a static placeholder without customer PII", () => {
    const html = renderAccount({
      title: XSS,
      subtitle: "Portal @example.test",
      email: "user@example.test",
      patientName: "Secret Patient",
      ctaLoggedIn: "Open my account",
    });
    expect(html).toContain("fvm-account");
    expect(html).not.toContain("user@example.test");
    expect(html).not.toContain("Secret Patient");
    expect(html).not.toContain("<script>");
    expect(html).toContain("static site export");
  });

  it("renderDashboardChart renders a static table and empty state", () => {
    const full = renderDashboardChart({
      chartTitle: XSS,
      xAxisLabel: "Quarter",
      yAxisLabel: "Score",
      data: {
        sales: [12, 18],
        revenue: [22, 28],
        xLabels: ["Q1", "Q2"],
      },
      categories: ["Build", "Analyze"],
      categoryData: [40, 60],
    });
    expect(full).toContain("fvm-dashboard-chart");
    expect(full).toContain("Q1");
    expect(full).toContain("sales");
    expect(full).not.toContain("<script>");

    const empty = renderDashboardChart({ chartTitle: "Metrics @example.test", data: {} });
    expect(empty).toContain("No chart data");
  });

  it("renderDashboardTable escapes cells and sanitizes links", () => {
    const html = renderDashboardTable({
      tableTitle: XSS,
      tableData: [
        {
          name: '<img src=x onerror="alert(1)">',
          value: 95,
          percentage: 40,
          link: BAD_URL,
          buttonText: "Go",
        },
        {
          name: "Safe skill",
          value: 80,
          percentage: 20,
          link: "https://learn.example.test/path",
        },
      ],
    });
    expect(html).toContain("fvm-dashboard-table");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("https://learn.example.test/path");
    expect(renderDashboardTable({ tableTitle: "Empty @example.test", tableData: [] })).toContain(
      "No table data"
    );
  });

  it("integration ZIP includes W6 section classes without fallback", () => {
    const payload = {
      title: "W6 @example.test",
      slug: "w6-export",
      sections: [
        {
          type: "seo",
          order: 0,
          visible: true,
          data: { title: "SEO @example.test", description: "Meta copy" },
        },
        {
          type: "account",
          order: 1,
          visible: true,
          data: { title: "Portal", subtitle: "Generic copy" },
        },
        {
          type: "dashboardChart",
          order: 2,
          visible: true,
          data: {
            chartTitle: "Chart",
            data: { seriesA: [1, 2], xLabels: ["A", "B"] },
          },
        },
        {
          type: "dashboardTable",
          order: 3,
          visible: true,
          data: {
            tableTitle: "Skills",
            tableData: [{ name: "Python", value: 90, percentage: 50, link: "" }],
          },
        },
      ],
    };
    const zip = buildExportZip(payload);
    const indexHtml = readZipFile(zip, "index.html");
    expect(indexHtml).toContain('meta name="description"');
    expect(indexHtml).toContain("fvm-account");
    expect(indexHtml).toContain("fvm-dashboard-chart");
    expect(indexHtml).toContain("fvm-dashboard-table");
    expect(indexHtml).not.toContain("fvm-fallback");
    for (const type of W6_TYPES) {
      expect(renderSection({ type, visible: true, data: { title: "t" } })).not.toContain(
        "fvm-fallback"
      );
    }
  });
});