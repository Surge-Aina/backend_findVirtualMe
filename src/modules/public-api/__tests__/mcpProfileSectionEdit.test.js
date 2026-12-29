const mongoose = require("mongoose");
const express = require("express");
const request = require("supertest");

const User = require("../../../shared/models/User");
const Portfolio = require("../../portfolios/models/Portfolio");
const PortfolioDraft = require("../../portfolios/models/PortfolioDraft");
const { createKey } = require("../apiKey.service");
const { mountMcp } = require("../mcp");
const { resetPublicApiRateLimits } = require("../rateLimit");
const profileSectionEditService = require("../profileSectionEdit.service");
const {
  validateProfileSectionPatch,
  SectionDataValidationError,
} = require("../../portfolios/profileSectionPatch");

const app = express();
app.use(express.json());
mountMcp(app);

const EVIL = "javascript:alert('synthetic')";
const FLAG = "FEATURE_MCP_PROFILE_SECTION_EDIT_ENABLED";

function nonce() {
  return `${Date.now().toString(36)}${Math.random().toString(16).slice(2, 8)}`;
}

async function createUser() {
  const id = nonce();
  return User.create({
    username: `mcp_profile_${id}`,
    email: `profile.${id}@example.test`,
    password: "synthetic-password",
    userKey: `uk_${id}`,
    practiceId: `pid_${id}`,
    role: "customer",
  });
}

function mcpHeaders(secret) {
  return { Authorization: `Bearer ${secret}`, Accept: "application/json, text/event-stream" };
}

async function callTool(secret, name, args) {
  return request(app)
    .post("/api/mcp")
    .set(mcpHeaders(secret))
    .send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } });
}

function toolCallText(res) {
  const root = typeof res.body === "object" ? res.body : JSON.parse(String(res.body));
  return String(root?.result?.content?.[0]?.text ?? "");
}

describe("MCP profile section edit", () => {
  const flagSnapshot = process.env[FLAG];

  beforeEach(() => {
    resetPublicApiRateLimits();
    process.env.MCP_SITE_TOOLS_ENABLED = "true";
    process.env.SITE_DRAFTS_ENABLED = "true";
    process.env[FLAG] = "true";
  });

  afterEach(() => {
    if (flagSnapshot === undefined) delete process.env[FLAG];
    else process.env[FLAG] = flagSnapshot;
  });

  it.each([
    ["unset", () => delete process.env[FLAG]],
    [
      "false",
      () => {
        process.env[FLAG] = "false";
      },
    ],
    [
      "TRUE",
      () => {
        process.env[FLAG] = "TRUE";
      },
    ],
  ])("parity: flag %s omits profile tools from tools/list", async (_label, setFlag) => {
    setFlag();
    const user = await createUser();
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ProfileList" });
    const listed = await request(app)
      .post("/api/mcp")
      .set(mcpHeaders(key.secret))
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    const body = JSON.stringify(listed.body);
    expect(body).not.toContain("update_site_profile_section");
    expect(body).not.toContain("add_site_profile_section");
  });

  it("flag off: direct service call returns not_found and writes nothing", async () => {
    delete process.env[FLAG];
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `profile-off-${nonce()}`,
      title: "Profile Off",
      template: "agent",
      sections: [{ _id: sid, type: "languages", order: 0, data: { items: [] } }],
    });
    await expect(
      profileSectionEditService.updateSiteProfileSection({
        auth: { userId: user._id, key: { scopes: ["sites:write"] } },
        siteId: site._id.toString(),
        sectionId: sid.toString(),
        fields: { sectionTitle: "Languages" },
      })
    ).rejects.toMatchObject({ code: "not_found" });
    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeNull();
  });

  it("edits profile sections, adds caseStudy, and scrubs testimonial responses", async () => {
    const user = await createUser();
    const sectionIds = {
      caseStudy: new mongoose.Types.ObjectId(),
      certifications: new mongoose.Types.ObjectId(),
      languages: new mongoose.Types.ObjectId(),
      process: new mongoose.Types.ObjectId(),
      testimonials: new mongoose.Types.ObjectId(),
    };
    const site = await Portfolio.create({
      owner: user._id,
      slug: `profile-${nonce()}`,
      title: "Profile Site",
      template: "agent",
      visibility: "public",
      sections: [
        { _id: sectionIds.caseStudy, type: "caseStudy", order: 0, data: {} },
        { _id: sectionIds.certifications, type: "certifications", order: 1, data: { items: [] } },
        { _id: sectionIds.languages, type: "languages", order: 2, data: { items: [] } },
        { _id: sectionIds.process, type: "process", order: 3, data: { steps: [] } },
        {
          _id: sectionIds.testimonials,
          type: "testimonials",
          order: 4,
          data: {
            sectionTitle: "Reviews",
            items: [
              {
                name: "Visible",
                quote: "Great work",
                approved: true,
                email: "secret@example.test",
              },
              {
                name: "Hidden",
                quote: "Nope",
                approved: false,
                email: "hidden@example.test",
              },
            ],
          },
        },
      ],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "ProfileEdit" });

    const csRes = await callTool(key.secret, "update_site_profile_section", {
      siteId: site._id.toString(),
      sectionId: sectionIds.caseStudy.toString(),
      fields: {
        title: "Growth sprint",
        challenge: "c".repeat(4000),
        solution: "Built APIs",
        outcome: "Shipped on time",
        link: "/case-studies/growth",
      },
    });
    expect(JSON.parse(toolCallText(csRes)).versionNumber).toBeGreaterThan(0);

    const certRes = await callTool(key.secret, "update_site_profile_section", {
      siteId: site._id.toString(),
      sectionId: sectionIds.certifications.toString(),
      fields: {
        items: [{ name: "PMP", issuer: "PMI", url: "https://pmi.example.test/pmp" }],
      },
    });
    expect(JSON.parse(toolCallText(certRes)).section.data.items).toHaveLength(1);

    const langRes = await callTool(key.secret, "update_site_profile_section", {
      siteId: site._id.toString(),
      sectionId: sectionIds.languages.toString(),
      fields: { items: [{ name: "English", proficiency: "Native" }] },
    });
    expect(JSON.parse(toolCallText(langRes)).section.type).toBe("languages");

    const processRes = await callTool(key.secret, "update_site_profile_section", {
      siteId: site._id.toString(),
      sectionId: sectionIds.process.toString(),
      fields: {
        sectionTitle: "How we work",
        steps: [{ number: 1, title: "Discover", description: "Learn context" }],
      },
    });
    expect(JSON.parse(toolCallText(processRes)).section.data.steps).toHaveLength(1);

    const testimonialRes = await callTool(key.secret, "update_site_profile_section", {
      siteId: site._id.toString(),
      sectionId: sectionIds.testimonials.toString(),
      fields: {
        items: [{ name: "Visible", quote: "Updated quote", service: "Consulting", location: "Austin" }],
      },
    });
    const testimonialPayload = JSON.parse(toolCallText(testimonialRes));
    expect(testimonialPayload.section.data.items).toHaveLength(1);
    expect(testimonialPayload.section.data.items[0].quote).toBe("Updated quote");
    expect(JSON.stringify(testimonialPayload)).not.toContain("hidden@example.test");
    expect(JSON.stringify(testimonialPayload)).not.toContain("secret@example.test");

    const draft = await PortfolioDraft.findOne({ portfolioId: site._id }).lean();
    const testimonialSection = draft.sections.find((s) => s.type === "testimonials");
    expect(testimonialSection.data.items.some((row) => row.email === "hidden@example.test")).toBe(
      true
    );

    const addRes = await callTool(key.secret, "add_site_profile_section", {
      siteId: site._id.toString(),
      type: "caseStudy",
      position: 0,
      fields: { title: "Second case" },
    });
    const addPayload = JSON.parse(toolCallText(addRes));
    expect(addPayload.section.type).toBe("caseStudy");
    expect(addPayload.versionNumber).toBeGreaterThan(0);

    const published = await Portfolio.findById(site._id).lean();
    expect(published.sections.find((s) => s.type === "languages").data.items || []).toHaveLength(0);
  });

  describe("profileSectionPatch length boundaries", () => {
    it("allows 512-char http(s) URLs and 4000-char narrative fields", () => {
      const okUrl = `https://example.test/${"p".repeat(512 - "https://example.test/".length)}`;
      const out = validateProfileSectionPatch("caseStudy", {
        link: okUrl,
        challenge: "x".repeat(4000),
      });
      expect(out.link).toBe(okUrl);
      expect(out.challenge).toHaveLength(4000);

      expect(() =>
        validateProfileSectionPatch("caseStudy", {
          link: `https://example.test/${"q".repeat(513)}`,
        })
      ).toThrow(SectionDataValidationError);

      expect(() =>
        validateProfileSectionPatch("caseStudy", {
          challenge: "y".repeat(4001),
        })
      ).toThrow(SectionDataValidationError);
    });

    it("rejects unknown keys", () => {
      expect(() =>
        validateProfileSectionPatch("languages", { sectionTitle: "Ok", extra: "nope" })
      ).toThrow(SectionDataValidationError);
    });

    it("caps testimonial quote at 512 characters", () => {
      const ok = validateProfileSectionPatch("testimonials", {
        items: [{ quote: "q".repeat(512) }],
      });
      expect(ok.items[0].quote).toHaveLength(512);
      expect(() =>
        validateProfileSectionPatch("testimonials", {
          items: [{ quote: "q".repeat(513) }],
        })
      ).toThrow(SectionDataValidationError);
    });

    it("allows testimonial quote, name, service, and location only", () => {
      const out = validateProfileSectionPatch("testimonials", {
        items: [{ quote: "Great", name: "Pat", service: "Design", location: "TX" }],
      });
      expect(out.items[0]).toEqual({
        quote: "Great",
        name: "Pat",
        service: "Design",
        location: "TX",
      });
      expect(() =>
        validateProfileSectionPatch("testimonials", {
          items: [{ quote: "X", name: "Y", role: "CEO" }],
        })
      ).toThrow(SectionDataValidationError);
    });

    it("accepts process step number 0 and short string numbers", () => {
      const zero = validateProfileSectionPatch("process", {
        steps: [{ number: 0, title: "Start", description: "Kickoff" }],
      });
      expect(zero.steps[0].number).toBe(0);
      const asString = validateProfileSectionPatch("process", {
        steps: [{ number: "1", title: "Plan", description: "Outline" }],
      });
      expect(asString.steps[0].number).toBe("1");
    });

    it("caps process step description at 512 characters", () => {
      const ok = validateProfileSectionPatch("process", {
        steps: [{ title: "S", description: "d".repeat(512) }],
      });
      expect(ok.steps[0].description).toHaveLength(512);
      expect(() =>
        validateProfileSectionPatch("process", {
          steps: [{ title: "S", description: "d".repeat(513) }],
        })
      ).toThrow(SectionDataValidationError);
    });
  });

  it("rejects invalid fields on add before draft write", async () => {
    const user = await createUser();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `add-fields-${nonce()}`,
      title: "Add Fields",
      template: "agent",
      sections: [{ _id: new mongoose.Types.ObjectId(), type: "languages", order: 0, data: {} }],
    });

    await expect(
      profileSectionEditService.addSiteProfileSection({
        auth: { user: { _id: user._id }, authType: "api_key" },
        siteId: site._id.toString(),
        type: "languages",
        fields: [],
      })
    ).rejects.toMatchObject({ code: "validation_error" });
    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeNull();
  });

  it("rejects explicit null fields on add before draft write", async () => {
    const user = await createUser();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `add-null-fields-${nonce()}`,
      title: "Add Null Fields",
      template: "agent",
      sections: [{ _id: new mongoose.Types.ObjectId(), type: "languages", order: 0, data: {} }],
    });

    await expect(
      profileSectionEditService.addSiteProfileSection({
        auth: { user: { _id: user._id }, authType: "api_key" },
        siteId: site._id.toString(),
        type: "languages",
        fields: null,
      })
    ).rejects.toMatchObject({ code: "validation_error", details: { field: "fields" } });
    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeNull();
  });

  it("rejects unsafe URLs and forbidden keys before draft write", async () => {
    const user = await createUser();
    const sid = new mongoose.Types.ObjectId();
    const site = await Portfolio.create({
      owner: user._id,
      slug: `reject-profile-${nonce()}`,
      title: "Reject Profile",
      template: "agent",
      sections: [{ _id: sid, type: "certifications", order: 0, data: { items: [] } }],
    });
    const key = await createKey({ userId: user._id, scopes: ["sites:write"], name: "Reject" });

    const badUrl = await callTool(key.secret, "update_site_profile_section", {
      siteId: site._id.toString(),
      sectionId: sid.toString(),
      fields: { items: [{ name: "X", url: EVIL }] },
    });
    expect(JSON.parse(toolCallText(badUrl)).code).toBe("validation_error");
    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeNull();

    const proto = await request(app)
      .post("/api/mcp")
      .set(mcpHeaders(key.secret))
      .send({
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: {
          name: "update_site_profile_section",
          arguments: {
            siteId: site._id.toString(),
            sectionId: sid.toString(),
            fields: JSON.parse('{"__proto__":{"polluted":true},"sectionTitle":"Bad"}'),
          },
        },
      });
    expect(toolCallText(proto)).toContain("validation_error");
    expect(await PortfolioDraft.exists({ portfolioId: site._id })).toBeNull();
  });
});