const { coreSectionPublicData } = require("../sectionDetailTools");
const {
  isSensitivePublicDataKey,
  scrubPublicSectionData,
} = require("../../../shared/publicDataScrub");

function collectAllKeys(value, acc = new Set()) {
  if (Array.isArray(value)) {
    value.forEach((entry) => collectAllKeys(entry, acc));
    return acc;
  }
  if (value && typeof value === "object") {
    for (const [key, nested] of Object.entries(value)) {
      acc.add(key);
      collectAllKeys(nested, acc);
    }
  }
  return acc;
}

function expectNoSensitiveKeysAnywhere(payload) {
  for (const key of collectAllKeys(payload)) {
    expect(isSensitivePublicDataKey(key)).toBe(false);
  }
}

function syntheticLeakPayload(content = {}) {
  return {
    ownerId: "oid-top",
    ownerEmail: "owner.leak@example.test",
    accessToken: "access-top-token",
    __v: 4,
    _internal: "hidden",
    ...content,
    nested: {
      owner: "nested-owner",
      token: "nested-token",
      credentialStore: { api_key: "key-leak" },
    },
  };
}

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

  it.each([
    ["stats", { headline: "Impact stats", items: [{ label: "Clients", value: "12" }] }],
    ["seo", { title: "SEO title", description: "Meta description" }],
    ["blog", { title: "Blog", posts: [{ title: "Post 1", slug: "post-1" }] }],
    ["process", { title: "How we work", steps: [{ title: "Step 1", body: "Details" }] }],
    ["team", { title: "Team", members: [{ name: "Alex", role: "Lead" }] }],
  ])("scrubs default allowlist sections for %s", (type, content) => {
    const data = coreSectionPublicData({
      type,
      data: syntheticLeakPayload(content),
    });
    expectNoSensitiveKeysAnywhere(data);
    expect(data.headline || data.title).toBeTruthy();
    const json = JSON.stringify(data);
    expect(json).not.toContain("oid-top");
    expect(json).not.toContain("owner.leak@example.test");
    expect(json).not.toContain("access-top-token");
    expect(json).not.toContain("nested-owner");
  });

  it("scrubs Faq component views shaped like publicSectionView", () => {
    const view = scrubPublicSectionData({
      sectionId: "507f1f77bcf86cd799439011",
      type: "Faq",
      blockType: "faq",
      order: 2,
      visible: true,
      props: syntheticLeakPayload({
        title: "Questions",
        items: [
          {
            question: "What is synthetic?",
            answer: "Test content",
            ownerEmail: "faq-leak@example.test",
          },
        ],
      }),
    });
    expectNoSensitiveKeysAnywhere(view);
    expect(view.props.title).toBe("Questions");
    expect(view.props.items[0].question).toBe("What is synthetic?");
    expect(JSON.stringify(view)).not.toContain("faq-leak@example.test");
  });
});