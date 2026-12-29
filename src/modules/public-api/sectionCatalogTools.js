const { z } = require("zod");
const { isMcpSectionCatalogWritesEnabled } = require("../../shared/config/mcpSectionCatalogWrites");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const sectionCatalogToolsService = require("./sectionCatalogTools.service");

function registerSectionCatalogMcpTools(server, auth, { ownerId, onlySiteId }) {
  if (!isMcpSectionCatalogWritesEnabled() || !isSiteDraftsEnabled()) return;

  const hasScope = (scope) => (auth.key?.scopes || []).includes(scope);

  server.registerTool(
    "add_site_section",
    {
      description:
        "Add a template catalog core section to the site draft (hero, summary, projects, contact, etc.).",
      inputSchema: {
        siteId: z.string(),
        type: z.string(),
        position: z.number().int().min(0).optional(),
      },
    },
    async ({ siteId, type, position }) => {
      if (!hasScope("sites:write")) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                code: "insufficient_scope",
                requiredScope: "sites:write",
              }),
            },
          ],
        };
      }
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await sectionCatalogToolsService.addSiteSection({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          type,
          position,
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (err instanceof sectionCatalogToolsService.SectionCatalogToolsError && err.code === "not_found") {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        const code = err.code || "internal_error";
        const message = err.message || "Request failed";
        const payload = { code, message };
        if (err.details && typeof err.details === "object") payload.details = err.details;
        return { isError: true, content: [{ type: "text", text: JSON.stringify(payload) }] };
      }
    }
  );

  server.registerTool(
    "remove_site_section",
    {
      description: "Remove one catalog core section from the site draft (requires confirm: true).",
      inputSchema: {
        siteId: z.string(),
        sectionId: z.string(),
        confirm: z.boolean(),
      },
    },
    async ({ siteId, sectionId, confirm }) => {
      if (!hasScope("sites:write")) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: JSON.stringify({
                code: "insufficient_scope",
                requiredScope: "sites:write",
              }),
            },
          ],
        };
      }
      if (onlySiteId && onlySiteId !== String(siteId)) {
        return { isError: true, content: [{ type: "text", text: "not_found" }] };
      }
      try {
        const data = await sectionCatalogToolsService.removeSiteSection({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          sectionId,
          confirm,
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (err instanceof sectionCatalogToolsService.SectionCatalogToolsError && err.code === "not_found") {
          return { isError: true, content: [{ type: "text", text: "not_found" }] };
        }
        const code = err.code || "internal_error";
        const message = err.message || "Request failed";
        const payload = { code, message };
        if (err.details && typeof err.details === "object") payload.details = err.details;
        return { isError: true, content: [{ type: "text", text: JSON.stringify(payload) }] };
      }
    }
  );
}

module.exports = {
  registerSectionCatalogMcpTools,
};