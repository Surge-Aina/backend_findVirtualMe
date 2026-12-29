const { coreSectionPublicData } = require("../sectionDetailTools");

describe("sectionDetailTools coreSectionPublicData", () => {
  it("recursively drops nested owner and secret fields via allowlists", () => {
    const data = coreSectionPublicData({
      type: "projects",
      data: {
        ownerId: "top-owner",
        items: [
          {
            title: "Demo",
            owner: "nested",
            accessToken: "secret-val",
            _internal: "x",
          },
        ],
      },
    });
    expect(data).toEqual({
      items: [{ title: "Demo" }],
    });
    expect(JSON.stringify(data)).not.toContain("owner");
    expect(JSON.stringify(data)).not.toContain("accessToken");
  });
});