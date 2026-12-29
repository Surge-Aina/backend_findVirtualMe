const Portfolio = require("../portfolios/models/Portfolio");
const PortfolioDraft = require("../portfolios/models/PortfolioDraft");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const { isFeatureComponentId } = require("../portfolios/models/componentRegistry");
const { publicSectionView } = require("../portfolios/component.service");
const { SiteToolsError } = require("./siteTools.service");
const portfolioService = require("../portfolios/portfolio.service");
const mongoose = require("mongoose");

function stripInternalFromData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const out = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith("_") || key === "owner" || key === "token" || key === "secret") continue;
    if (key === "__proto__" || key === "constructor" || (typeof key === "string" && key.startsWith("$"))) {
      continue;
    }
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      out[key] = stripInternalFromData(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function sectionIdMatches(section, sectionId) {
  const id = section?._id;
  if (id == null) return false;
  return String(id) === String(sectionId);
}

async function assertOwnedSiteRead(ownerId, siteId) {
  if (!mongoose.isValidObjectId(siteId)) {
    throw new SiteToolsError(404, "not_found", "Site not found");
  }
  const owned = await portfolioService.assertPortfolioOwner(siteId, ownerId);
  if (!owned.ok) {
    const status = owned.status === 403 ? 404 : owned.status;
    throw new SiteToolsError(status, "not_found", "Site not found");
  }
}

async function resolveSectionsForInspection(siteId) {
  const portfolio = await Portfolio.findOne({ _id: siteId }).select("template sections").lean();
  if (!portfolio) return null;

  let sections = portfolio.sections || [];
  let dataSource = "published";

  if (isSiteDraftsEnabled()) {
    const draft = await PortfolioDraft.findOne({ portfolioId: siteId }).lean();
    if (draft?.sections?.length) {
      sections = draft.sections;
      dataSource = "draft";
    }
  }

  return {
    template: portfolio.template,
    sections,
    dataSource,
  };
}

function coreSectionPayload(section) {
  return {
    sectionId: String(section._id),
    type: section.type,
    order: section.order ?? 0,
    visible: section.visible !== false,
    kind: "core",
    data: stripInternalFromData(section.data && typeof section.data === "object" ? section.data : {}),
  };
}

async function getSiteSection({ ownerId, siteId, sectionId, onlySiteId }) {
  if (onlySiteId && String(siteId) !== String(onlySiteId)) {
    throw new SiteToolsError(404, "not_found", "Site not found");
  }

  await assertOwnedSiteRead(ownerId, siteId);

  const resolved = await resolveSectionsForInspection(siteId);
  if (!resolved) {
    throw new SiteToolsError(404, "not_found", "Site not found");
  }

  const section = (resolved.sections || []).find((s) => sectionIdMatches(s, sectionId));
  if (!section) {
    throw new SiteToolsError(404, "not_found", "Section not found");
  }

  const base = {
    siteId: String(siteId),
    dataSource: resolved.dataSource,
  };

  if (isFeatureComponentId(section.type)) {
    const view = publicSectionView(section, resolved.template);
    if (!view) {
      throw new SiteToolsError(404, "not_found", "Section not found");
    }
    return { ...base, section: view };
  }

  return { ...base, section: coreSectionPayload(section) };
}

const READ_ONLY_TOOL_ANNOTATIONS = { readOnlyHint: true, destructiveHint: false };

function registerSectionDetailMcpTool(server, auth, { ownerId, onlySiteId }) {
  const { isMcpSectionDetailEnabled } = require("../../shared/config/mcpSectionDetail");
  const { z } = require("zod");

  if (!isMcpSectionDetailEnabled()) return;

  server.registerTool(
    "get_site_section",
    {
      description:
        "Read one owned site section (component props or core section data). No writes.",
      inputSchema: {
        siteId: z.string(),
        sectionId: z.string(),
      },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async ({ siteId, sectionId }) => {
      if (!(auth.key?.scopes || []).includes("sites:read")) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                code: "insufficient_scope",
                requiredScope: "sites:read",
              }),
            },
          ],
        };
      }
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await getSiteSection({ ownerId, siteId, sectionId, onlySiteId });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (err instanceof SiteToolsError && err.code === "not_found") {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        const code = err.code || "internal_error";
        const message = err.message || "Request failed";
        return {
          isError: true,
          content: [{ type: "text", text: JSON.stringify({ code, message }) }],
        };
      }
    }
  );
}

module.exports = {
  getSiteSection,
  registerSectionDetailMcpTool,
  stripInternalFromData,
};