const { z } = require("zod");
const { isMcpBusinessSectionEditEnabled } = require("../../shared/config/mcpBusinessSectionEdit");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const businessSectionEditService = require("./businessSectionEdit.service");

function registerBusinessSectionEditMcpTools(server, auth, { onlySiteId }) {
  if (!isMcpBusinessSectionEditEnabled() || !isSiteDraftsEnabled()) return;

  const hasScope = (scope) => (auth.key?.scopes || []).includes(scope);

  server.registerTool(
    "update_site_business_section",
    {
      description:
        "Patch one business section on the site draft (services, hours, faq, seo) by section id.",
      inputSchema: {
        siteId: z.string(),
        sectionId: z.string(),
        fields: z.record(z.unknown()),
      },
    },
    async ({ siteId, sectionId, fields }) => {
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
        const data = await businessSectionEditService.updateSiteBusinessSection({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          sectionId,
          fields: fields || {},
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (
          err instanceof businessSectionEditService.BusinessSectionEditError &&
          err.code === "not_found"
        ) {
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
  registerBusinessSectionEditMcpTools,
};