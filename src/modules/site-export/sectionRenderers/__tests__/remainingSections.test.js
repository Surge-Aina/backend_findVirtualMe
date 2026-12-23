const crypto = require("crypto");
const { buildExportZip } = require("../../exportSite");
const { renderSection, RENDERERS } = require("../index");
const { renderSkills } = require("../renderSkills");
const { renderVideoEmbed } = require("../renderVideoEmbed");
const { renderBookingRequest } = require("../renderBookingRequest");
const { renderClientLogos } = require("../renderClientLogos");
const { renderCertifications } = require("../renderCertifications");
const { renderCaseStudy } = require("../renderCaseStudy");
const { renderProcess } = require("../renderProcess");
const { puckPropsToSectionData } = require("../../../portfolios/models/featureComponentAdapters");
const { renderLanguages } = require("../renderLanguages");
const { renderQrCode } = require("../renderQrCode");
const { renderVoucherOffer } = require("../renderVoucherOffer");
const { isCodeExportEnabled } = require("../../../../shared/config/featureCodeExport");

const XSS = '<script>alert(1)</script>';
const ATTR_XSS = '" onload="alert(1)';
const BAD_URL = "javascript:alert(1)";
const DATA_URL = "data:text/html,evil";
const YT_ID = "dQw4w9WgXcQ";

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

const NEW_RENDERER_TYPES = [
  "videoEmbed",
  "bookingRequest",
  "clientLogos",
  "certifications",
  "caseStudy",
  "process",
  "languages",
  "qrCode",
  "voucherOffer",
];

describe("site-export remaining section renderers", () => {
  it("registers dedicated renderers for the nine remaining types", () => {
    for (const type of NEW_RENDERER_TYPES) {
      expect(RENDERERS[type]).toBeDefined();
      expect(typeof RENDERERS[type]).toBe("function");
    }
  });

  it("keeps core renderer output byte-identical", () => {
    const fixture = {
      sectionTitle: "Skills @example.test",
      items: ["TypeScript", { name: "Testing", level: "Advanced" }],
    };
    const once = renderSkills(fixture);
    const twice = renderSkills(fixture);
    expect(twice).toBe(once);
    expect(once).toContain("fvm-skills");
    expect(once).not.toContain("fvm-fallback");
  });

  it("renderVideoEmbed escapes copy and never iframes untrusted embed hosts", () => {
    const evilCases = [
      "https://evil.example.test/watch?v=x",
      `https://youtube.com.evil.test/embed/${YT_ID}`,
      `http://www.youtube.com/watch?v=${YT_ID}`,
      BAD_URL,
      DATA_URL,
    ];
    for (const embedUrl of evilCases) {
      const html = renderVideoEmbed({
        sectionTitle: XSS,
        title: ATTR_XSS,
        description: XSS,
        embedUrl,
      });
      expect(html).toContain("fvm-video-embed-block");
      expect(html).not.toContain("<iframe");
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("javascript:");
    }

    const youtube = renderVideoEmbed({
      title: "Talk @example.test",
      embedUrl: `https://www.youtube.com/watch?v=${YT_ID}`,
    });
    expect(youtube).toContain("<iframe");
    expect(youtube).toContain("youtube-nocookie.com/embed/");
    expect(youtube).toContain('sandbox="allow-scripts allow-same-origin allow-presentation"');
    expect(youtube).toContain('referrerpolicy="strict-origin-when-cross-origin"');
    expect(youtube).toContain('loading="lazy"');
    expect(youtube).not.toContain("fvm-fallback");

    const vimeo = renderVideoEmbed({ embedUrl: "https://vimeo.com/123456789" });
    expect(vimeo).toContain("player.vimeo.com/video/123456789");

    const loom = renderVideoEmbed({ embedUrl: "https://www.loom.com/share/AbCdEf12" });
    expect(loom).toContain("loom.com/embed/AbCdEf12");
  });

  it("renderVideoEmbed sanitizes hosted video and poster URLs", () => {
    const html = renderVideoEmbed({
      videoUrl: BAD_URL,
      posterImageUrl: DATA_URL,
      embedUrl: "",
    });
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:text/html");
    expect(html).not.toContain("<video");

    const safe = renderVideoEmbed({
      videoUrl: "https://cdn.example.test/clip.mp4",
      posterImageUrl: "https://cdn.example.test/poster.jpg",
    });
    expect(safe).toContain("https://cdn.example.test/clip.mp4");
    expect(safe).toContain('poster="https://cdn.example.test/poster.jpg"');
  });

  it("renderBookingRequest emits static semantic HTML without script vectors", () => {
    const html = renderBookingRequest({
      sectionTitle: XSS,
      intro: ATTR_XSS,
      services: [{ name: XSS }, "Consult @example.test"],
      minNoticeHours: 24,
      daysAheadMax: 14,
      timezone: "America/New_York",
      confirmationText: XSS,
      ctaUrl: BAD_URL,
    });
    expect(html).toContain("fvm-booking-request");
    expect(html).not.toContain("fvm-fallback");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("fvm-booking-static");
  });

  it("renderClientLogos escapes text and sanitizes logo and link URLs", () => {
    const html = renderClientLogos({
      sectionTitle: XSS,
      sectionIntro: ATTR_XSS,
      items: [
        {
          name: "Acme @example.test",
          logoUrl: BAD_URL,
          url: DATA_URL,
        },
        {
          name: "Safe partner",
          logoUrl: "https://cdn.example.test/logo.png",
          url: "https://partner.example.test",
        },
      ],
    });
    expect(html).toContain("fvm-client-logos");
    expect(html).not.toContain("fvm-fallback");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("Acme @example.test");
    expect(html).not.toContain("<script>");
    expect(html).toContain("https://cdn.example.test/logo.png");
  });

  it("renderCertifications and renderCaseStudy escape fields and sanitize links", () => {
    const certs = renderCertifications({
      sectionTitle: XSS,
      items: [
        {
          name: ATTR_XSS,
          issuer: "Example Board",
          credentialId: XSS,
          url: BAD_URL,
        },
      ],
    });
    expect(certs).toContain("fvm-certifications");
    expect(certs).not.toContain("javascript:");

    const cs = renderCaseStudy({
      title: XSS,
      client: "Client @example.test",
      challenge: ATTR_XSS,
      solution: "Fixed issue",
      outcome: "Improved KPIs",
      metrics: [XSS, "40% faster"],
      link: DATA_URL,
    });
    expect(cs).toContain("fvm-case-study");
    expect(cs).not.toContain("data:text/html");
    expect(cs).not.toContain("<script>");
  });

  it("renderProcess prefers steps over legacy items when both exist", () => {
    process.env.FEATURE_COMPONENT_PROCESS_ENABLED = "true";
    const legacy = {
      sectionTitle: "Workflow",
      items: [{ number: 1, title: "Legacy item", description: "Old @example.test text" }],
    };
    const updated = puckPropsToSectionData(
      "Process",
      {
        sectionTitle: "Workflow",
        steps: [{ number: 1, title: "Updated step", description: "Exported @example.test text" }],
      },
      "handyman",
      legacy
    );
    const html = renderProcess(updated);
    expect(html).toContain("Updated step");
    expect(html).toContain("Exported @example.test text");
    expect(html).not.toContain("Legacy item");
    delete process.env.FEATURE_COMPONENT_PROCESS_ENABLED;
  });

  it("renderProcess, renderLanguages, renderQrCode, and renderVoucherOffer are safe", () => {
    const processHtml = renderProcess({
      sectionTitle: XSS,
      steps: [{ title: ATTR_XSS, description: XSS }],
    });
    expect(processHtml).toContain("fvm-process");
    expect(processHtml).not.toContain("<script>");

    const langHtml = renderLanguages({
      sectionTitle: XSS,
      items: [{ name: ATTR_XSS, proficiency: "Native" }],
    });
    expect(langHtml).toContain("fvm-languages");

    const qrHtml = renderQrCode({
      title: XSS,
      caption: ATTR_XSS,
      target: BAD_URL,
    });
    expect(qrHtml).toContain("fvm-qr-code");
    expect(qrHtml).not.toContain("javascript:");

    const voucherHtml = renderVoucherOffer({
      title: XSS,
      description: ATTR_XSS,
      code: XSS,
      expiresAt: "2026-12-31",
      terms: XSS,
      ctaUrl: DATA_URL,
    });
    expect(voucherHtml).toContain("fvm-voucher-offer");
    expect(voucherHtml).not.toContain("data:text/html");
  });

  it("seo and dashboard types still use fallback renderer", () => {
    for (const type of ["seo", "account", "dashboardChart", "dashboardTable"]) {
      const html = renderSection({ type, visible: true, data: { title: XSS } });
      expect(html).toContain("fvm-fallback");
    }
  });

  it("integration ZIP is deterministic and includes new section classes", () => {
    const payload = {
      title: "Remaining sections @example.test",
      slug: "remaining-sections",
      sections: [
        {
          type: "videoEmbed",
          order: 0,
          visible: true,
          data: {
            sectionTitle: "Video",
            embedUrl: `https://youtu.be/${YT_ID}`,
          },
        },
        {
          type: "bookingRequest",
          order: 1,
          visible: true,
          data: { sectionTitle: "Book", services: ["Consult"] },
        },
        {
          type: "clientLogos",
          order: 2,
          visible: true,
          data: { items: [{ name: "LogoCo", logoUrl: "https://cdn.example.test/l.png" }] },
        },
        {
          type: "certifications",
          order: 3,
          visible: true,
          data: { items: [{ name: "Cert A", issuer: "Board" }] },
        },
        {
          type: "caseStudy",
          order: 4,
          visible: true,
          data: { title: "Case", challenge: "Problem", solution: "Fix" },
        },
        { type: "process", order: 5, visible: true, data: { steps: [{ title: "Step 1" }] } },
        {
          type: "languages",
          order: 6,
          visible: true,
          data: { items: [{ name: "English", proficiency: "Fluent" }] },
        },
        {
          type: "qrCode",
          order: 7,
          visible: true,
          data: { title: "Scan", target: "https://example.test/landing" },
        },
        {
          type: "voucherOffer",
          order: 8,
          visible: true,
          data: { title: "Offer", description: "Save", ctaUrl: "https://example.test/offer" },
        },
      ],
    };

    const zipA = buildExportZip(payload);
    const zipB = buildExportZip(payload);
    expect(Buffer.compare(zipA, zipB)).toBe(0);
    const hashA = crypto.createHash("sha256").update(zipA).digest("hex");
    const hashB = crypto.createHash("sha256").update(zipB).digest("hex");
    expect(hashA).toBe(hashB);

    const indexHtml = readZipFile(zipA, "index.html");
    expect(indexHtml).toContain("fvm-video-embed-block");
    expect(indexHtml).toContain("fvm-booking-request");
    expect(indexHtml).not.toContain("fvm-fallback");
  });

  it("FEATURE_CODE_EXPORT_ENABLED is off unless env is exactly true (see siteExport.test.js for HTTP 404)", () => {
    const prev = process.env.FEATURE_CODE_EXPORT_ENABLED;
    process.env.FEATURE_CODE_EXPORT_ENABLED = "";
    expect(isCodeExportEnabled()).toBe(false);
    if (prev === undefined) delete process.env.FEATURE_CODE_EXPORT_ENABLED;
    else process.env.FEATURE_CODE_EXPORT_ENABLED = prev;
  });
});