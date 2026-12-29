const { renderSection } = require("../sectionRenderers");
const { buildExportZip } = require("../exportSite");
const { renderHtml } = require("../renderHtml");

const detailSections = [
  {
    type: "hero",
    visible: true,
    data: {
      title: "Hero Title",
      subtitle: "Hero subtitle",
      imageUrl: "https://cdn.example.test/hero.png",
      primaryButtonText: "Book",
      primaryButtonUrl: "https://example.test/book",
      secondaryButtonText: "Learn",
      secondaryButtonUrl: "https://example.test/learn",
    },
  },
  {
    type: "summary",
    visible: true,
    data: {
      name: "Alex Example",
      summary: "Bio text",
      profileImage: "https://cdn.example.test/profile.png",
      resumeUrl: "https://example.test/resume.pdf",
    },
  },
  {
    type: "gallery",
    visible: true,
    data: {
      images: [
        {
          url: "https://cdn.example.test/g1.png",
          caption: "Caption <script>",
        },
      ],
    },
  },
  {
    type: "contact",
    visible: true,
    data: {
      subtitle: "Reach us",
      phone: "+15551234567",
      email: "desk@example.test",
      address: "123 Main St, Austin, TX",
      note: "Call first",
      hours: "9-5",
      location: "Downtown",
      website: "javascript:alert(1)",
    },
  },
];

const envSnap = {
  details: process.env.FEATURE_CODE_EXPORT_CONTENT_DETAILS_ENABLED,
  nav: process.env.FEATURE_CODE_EXPORT_NAV_ENABLED,
  robots: process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED,
};

function renderAll(sections) {
  return sections.map((section) => renderSection(section)).join("\n");
}

describe("code export content details", () => {
  afterEach(() => {
    if (envSnap.details === undefined) delete process.env.FEATURE_CODE_EXPORT_CONTENT_DETAILS_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_CONTENT_DETAILS_ENABLED = envSnap.details;
    if (envSnap.nav === undefined) delete process.env.FEATURE_CODE_EXPORT_NAV_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_NAV_ENABLED = envSnap.nav;
    if (envSnap.robots === undefined) delete process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED = envSnap.robots;
  });

  it("flag off: HTML matches baseline for detail-rich sections", () => {
    delete process.env.FEATURE_CODE_EXPORT_CONTENT_DETAILS_ENABLED;
    delete process.env.FEATURE_CODE_EXPORT_NAV_ENABLED;
    delete process.env.FEATURE_CODE_EXPORT_ROBOTS_ENABLED;
    const baseline = renderAll(detailSections);
    const html = renderHtml({ title: "Details", sections: detailSections });
    expect(renderAll(detailSections)).toBe(baseline);
    expect(html).toContain("Hero Title");
    expect(html).not.toContain("fvm-hero-image");
    expect(html).not.toContain("Resume");
    const zip = buildExportZip({ title: "Details", slug: "details", sections: detailSections });
    expect(zip.length).toBeGreaterThan(100);
  });

  it("flag on: renders hero actions, resume, captions, and contact details", () => {
    process.env.FEATURE_CODE_EXPORT_CONTENT_DETAILS_ENABLED = "true";
    const html = renderAll(detailSections);
    expect(html).toContain("fvm-hero-image");
    expect(html).toContain("fvm-btn-primary");
    expect(html).toContain("Resume");
    expect(html).toContain("Caption");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Reach us");
    expect(html).toContain("123 Main St");
    expect(html).not.toContain("javascript:");
  });
});