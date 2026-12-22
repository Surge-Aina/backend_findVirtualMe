const { buildExportZip } = require("../exportSite");
const { zipStore } = require("../zipStore");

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

function sampleSections() {
  return [
    {
      type: "hero",
      order: 0,
      visible: true,
      data: { practiceName: "Demo @example.test", tagline: "Synthetic portfolio" },
    },
  ];
}

describe("site-export (pure)", () => {
  it("produces byte-identical ZIP buffers for the same input", () => {
    const payload = {
      title: "Byte Test",
      slug: "byte-test",
      sections: sampleSections(),
      socialLinks: {},
    };
    const a = buildExportZip(payload);
    const b = buildExportZip(payload);
    expect(Buffer.compare(a, b)).toBe(0);
  });

  it("zipStore uses fixed metadata for determinism", () => {
    const first = zipStore([{ name: "a.txt", data: Buffer.from("hi", "utf8") }]);
    const second = zipStore([{ name: "a.txt", data: Buffer.from("hi", "utf8") }]);
    expect(Buffer.compare(first, second)).toBe(0);
  });

  it("escapes XSS and blocks unsafe URLs in index.html", () => {
    const zip = buildExportZip({
      title: '<script>alert("title")</script>',
      slug: "xss",
      sections: [
        {
          type: "blog",
          order: 0,
          visible: true,
          data: {
            sectionTitle: '<img src=x onerror="alert(1)">',
            posts: [
              {
                title: "<script>alert(1)</script>",
                excerpt: '" onload="alert(1)',
                image: "javascript:alert(1)",
                url: "data:text/html,<script>alert(1)</script>",
              },
            ],
          },
        },
      ],
    });
    const html = readZipFile(zip, "index.html");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain('onload="');
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:text/html");
    expect(readZipFile(zip, "styles.css")).toContain("fvm-section");
    expect(readZipFile(zip, "README.txt")).toContain("Self-hosting");
  });
});