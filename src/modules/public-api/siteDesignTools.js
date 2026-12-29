const { z } = require("zod");
const { isMcpSiteDesignSettingsEnabled } = require("../../shared/config/mcpSiteDesignSettings");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const siteDesignService = require("./siteDesign.service");

const READ_ONLY_TOOL_ANNOTATIONS = { readOnlyHint: true, destructiveHint: false };

function registerSiteDesignMcpTools(server, auth, { ownerId, onlySiteId }) {
  if (!isMcpSiteDesignSettingsEnabled()) return;

  const hasScope = (scope) => (auth.key?.scopes || []).includes(scope);

  function handleError(err) {
    if (err instanceof siteDesignService.SiteDesignError && err.code === "not_found") {
      return { isError: true, content: [{ type: "text", text: "not_found" }] };
    }
    const code = err.code || "internal_error";
    const message = err.message || "Request failed";
    const payload = { code, message };
    if (err.details && typeof err.details === "object") payload.details = err.details;
    return { isError: true, content: [{ type: "text", text: JSON.stringify(payload) }] };
  }

  server.registerTool(
    "get_site_design",
    {
      description:
        "Read layoutMode and navBrand for an owned site (draft values when present; does not create a draft).",
      inputSchema: { siteId: z.string() },
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async ({ siteId }) => {
      if (!hasScope("sites:read")) {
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
        const data = await siteDesignService.getSiteDesign({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        return handleError(err);
      }
    }
  );

  if (!isSiteDraftsEnabled()) return;

  server.registerTool(
    "update_site_design",
    {
      description:
        "Update layoutMode (agent template only) and/or navBrand on the site draft (merged with current values).",
      inputSchema: {
        siteId: z.string(),
        layoutMode: z.enum(["auto", "singleSection", "stacked"]).optional(),
        navBrand: z.record(z.unknown()).optional(),
      },
    },
    async ({ siteId, layoutMode, navBrand }) => {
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
        const data = await siteDesignService.updateSiteDesign({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          layoutMode,
          navBrand,
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        return handleError(err);
      }
    }
  );
}

module.exports = {
  registerSiteDesignMcpTools,
};