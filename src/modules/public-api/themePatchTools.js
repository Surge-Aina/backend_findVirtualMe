const { z } = require("zod");
const { isMcpThemePatchEnabled } = require("../../shared/config/mcpThemePatch");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const themePatchService = require("./themePatch.service");

function registerThemePatchMcpTools(server, auth, { ownerId, onlySiteId }) {
  if (!isMcpThemePatchEnabled() || !isSiteDraftsEnabled()) return;

  const hasScope = (scope) => (auth.key?.scopes || []).includes(scope);

  server.registerTool(
    "update_site_theme",
    {
      description:
        "Patch theme preset and/or color overrides on the site draft (agent template only).",
      inputSchema: {
        siteId: z.string(),
        themeId: z.string().optional(),
        colors: z.record(z.union([z.string(), z.null()])).optional(),
        resetColors: z.boolean().optional(),
      },
    },
    async ({ siteId, themeId, colors, resetColors }) => {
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
        const data = await themePatchService.updateSiteTheme({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          themeId,
          colors,
          resetColors,
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (err instanceof themePatchService.ThemePatchError && err.code === "not_found") {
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
  registerThemePatchMcpTools,
};