const { z } = require("zod");
const { isMcpLayoutToolsEnabled } = require("../../shared/config/mcpLayoutTools");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const layoutToolsService = require("./layoutTools.service");

function registerLayoutMcpTools(server, auth, { ownerId, onlySiteId }) {
  if (!isMcpLayoutToolsEnabled() || !isSiteDraftsEnabled()) return;

  const hasScope = (scope) => (auth.key?.scopes || []).includes(scope);

  server.registerTool(
    "reorder_site_sections",
    {
      description:
        "Reorder all sections on the site draft. sectionIds must list every draft section id exactly once.",
      inputSchema: {
        siteId: z.string(),
        sectionIds: z.array(z.string()).min(1),
      },
    },
    async ({ siteId, sectionIds }) => {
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
        const data = await layoutToolsService.reorderSiteSections({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          sectionIds,
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (err instanceof layoutToolsService.LayoutToolsError && err.code === "not_found") {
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
    "set_section_visibility",
    {
      description: "Show or hide one section on the site draft.",
      inputSchema: {
        siteId: z.string(),
        sectionId: z.string(),
        visible: z.boolean(),
      },
    },
    async ({ siteId, sectionId, visible }) => {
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
        const data = await layoutToolsService.setSectionVisibility({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          sectionId,
          visible,
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (err instanceof layoutToolsService.LayoutToolsError && err.code === "not_found") {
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
  registerLayoutMcpTools,
};