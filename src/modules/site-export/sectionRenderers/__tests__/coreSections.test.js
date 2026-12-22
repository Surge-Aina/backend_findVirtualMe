const crypto = require("crypto");
const { buildExportZip } = require("../../exportSite");
const { renderSection, RENDERERS } = require("../index");
const { renderSkills } = require("../renderSkills");
const { renderExperience } = require("../renderExperience");
const { renderEducation } = require("../renderEducation");
const { renderProjects } = require("../renderProjects");
const { renderTeam } = require("../renderTeam");
const { renderStats } = require("../renderStats");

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

const XSS = '<img src=x onerror="alert(1)">';
const BAD_URL = "javascript:alert(1)";

describe("site-export core section renderers", () => {
  it("registers dedicated renderers instead of fallback for core types", () => {
    for (const type of ["skills", "experience", "projects", "education", "team", "stats"]) {
      expect(RENDERERS[type]).toBeDefined();
      expect(typeof RENDERERS[type]).toBe("function");
    }
  });

  it("renderSkills escapes text and supports string or object items", () => {
    const html = renderSkills({
      sectionTitle: XSS,
      items: ["React", { name: XSS, level: "Advanced", category: "Engineering" }],
    });
    expect(html).toContain("fvm-skills");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img");
    expect(html).toContain("React");
  });

  it("renderExperience escapes timeline fields", () => {
    const html = renderExperience({
      items: [
        {
          title: XSS,
          company: "Acme @example.test",
          location: "Remote",
          startDate: "2020-01",
          endDate: "2022-06",
          description: '" onload="alert(1)',
          achievements: [XSS],
        },
      ],
    });
    expect(html).toContain("fvm-experience");
    expect(html).not.toContain('onload="');
    expect(html).toContain("2020-01 – 2022-06");
  });

  it("renderEducation renders degrees and awards safely", () => {
    const html = renderEducation({
      items: [
        {
          school: "Example University @example.test",
          degrees: [XSS, "B.S. Engineering"],
          fieldOfStudy: "CS",
          startDate: "2016",
          endDate: "2020",
          awards: ["Dean\u2019s list"],
        },
      ],
    });
    expect(html).toContain("fvm-education");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("B.S. Engineering");
  });

  it("renderProjects blocks unsafe URLs and escapes copy", () => {
    const html = renderProjects({
      items: [
        {
          name: XSS,
          description: "Built for @example.test",
          link: BAD_URL,
          githubUrl: "data:text/html, evil",
          liveUrl: "https://demo.example.test/app",
        },
      ],
    });
    expect(html).toContain("fvm-projects");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:text/html");
    expect(html).toContain("https://demo.example.test/app");
    expect(html).toContain('href="https://demo.example.test/app"');
  });

  it("renderTeam sanitizes image and profile URLs", () => {
    const html = renderTeam({
      sectionIntro: XSS,
      items: [
        {
          name: "Alex @example.test",
          role: "Designer",
          bio: "Synthetic bio",
          imageUrl: "//evil.test/photo.jpg",
          profileUrl: BAD_URL,
        },
      ],
    });
    expect(html).toContain("fvm-team");
    expect(html).not.toContain("//evil");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<img src=x");
  });

  it("renderExperience falls back to highlights when achievements are absent", () => {
    const html = renderExperience({
      items: [
        {
          title: "Developer",
          company: "Example @example.test",
          highlights: [XSS, "Delivered APIs for @example.test"],
        },
      ],
    });
    expect(html).toContain("Delivered APIs");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img");
  });

  it("renderProjects renders technology pills and sanitizes imageUrl", () => {
    const html = renderProjects({
      items: [
        {
          name: "Demo app",
          technologies: [XSS, "Node.js"],
          imageUrl: "https://cdn.example.test/projects/demo.png",
        },
      ],
    });
    expect(html).toContain("fvm-pill");
    expect(html).toContain("Node.js");
    expect(html).toContain('loading="lazy"');
    expect(html).toContain("https://cdn.example.test/projects/demo.png");

    const blocked = renderProjects({
      items: [
        {
          name: "Unsafe",
          technologies: [XSS],
          imageUrl: "java\tscript:alert(1)",
        },
      ],
    });
    expect(blocked).not.toContain("fvm-project-image");
    expect(blocked).not.toContain("javascript:");
    expect(blocked).toContain("fvm-pill");
    expect(blocked).not.toContain("<img src=x");
  });

  it("renderEducation falls back to legacy field when fieldOfStudy is empty", () => {
    const html = renderEducation({
      items: [{ school: "Example U @example.test", field: XSS }],
    });
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("fieldOfStudy");
  });

  it("renderStats supports items array and legacy healthcare fields", () => {
    const fromItems = renderStats({
      items: [
        { label: XSS, value: "99", suffix: "%", description: "Synthetic" },
      ],
    });
    expect(fromItems).toContain("fvm-stats");
    expect(fromItems).toContain("99%");
    expect(fromItems).not.toContain("<img");

    const legacy = renderStats({
      showStatsSection: true,
      yearsExperience: "10+",
      patientsServed: "1k",
      visibility: { doctorsCount: false },
    });
    expect(legacy).toContain("Years of experience");
    expect(legacy).toContain("10+");
    expect(legacy).not.toContain("doctorsCount");
    expect(legacy).not.toContain("visibility");
  });

  it("integration: ZIP uses core renderers and stays byte-identical", () => {
    const payload = {
      title: "Core sections @example.test",
      slug: "core-sections",
      sections: [
        {
          type: "skills",
          order: 0,
          visible: true,
          data: { items: ["TypeScript", { name: "Testing", level: "Pro" }] },
        },
        {
          type: "experience",
          order: 1,
          visible: true,
          data: {
            items: [
              {
                title: "Engineer",
                company: "Example Co",
                startDate: "2021",
                endDate: "",
                description: "Shipped features.",
                highlights: ["Improved latency"],
              },
            ],
          },
        },
        {
          type: "projects",
          order: 2,
          visible: true,
          data: {
            items: [
              {
                name: "Portfolio",
                link: "https://demo.example.test",
                description: "Demo",
                technologies: ["React"],
                imageUrl: "https://cdn.example.test/preview.png",
              },
            ],
          },
        },
        {
          type: "education",
          order: 3,
          visible: true,
          data: {
            items: [{ school: "Example U", degrees: ["B.S."], field: "Computer Science" }],
          },
        },
        {
          type: "team",
          order: 4,
          visible: true,
          data: {
            items: [
              {
                name: "Sam",
                role: "Lead",
                profileUrl: "https://linkedin.example.test/in/sam",
              },
            ],
          },
        },
        {
          type: "stats",
          order: 5,
          visible: true,
          data: { items: [{ label: "Clients", value: "12" }] },
        },
      ],
    };

    const html = renderSection({ type: "skills", visible: true, data: payload.sections[0].data });
    expect(html).toContain("fvm-skills");
    expect(html).not.toContain("fvm-fallback");

    const zipA = buildExportZip(payload);
    const zipB = buildExportZip(payload);
    expect(Buffer.compare(zipA, zipB)).toBe(0);
    const hashA = crypto.createHash("sha256").update(zipA).digest("hex");
    const hashB = crypto.createHash("sha256").update(zipB).digest("hex");
    expect(hashA).toBe(hashB);

    const indexHtml = readZipFile(zipA, "index.html");
    expect(indexHtml).toContain("fvm-skills");
    expect(indexHtml).toContain("fvm-experience");
    expect(indexHtml).toContain("fvm-projects");
    expect(indexHtml).toContain("fvm-pill");
    expect(indexHtml).toContain("Improved latency");
    expect(indexHtml).toContain("Computer Science");
    expect(indexHtml).toContain("fvm-education");
    expect(indexHtml).toContain("fvm-team");
    expect(indexHtml).toContain("fvm-stats");
    expect(indexHtml).not.toContain("fvm-fallback");
    expect(indexHtml).not.toContain("resumeKey");
    expect(indexHtml).not.toContain("profileImageKey");
  });
});