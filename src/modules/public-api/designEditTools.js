const { z } = require("zod");
const { isMcpDesignEditEnabled } = require("../../shared/config/mcpDesignEdit");
const { isSiteDraftsEnabled } = require("../../shared/config/siteDrafts");
const designEditService = require("./designEdit.service");

function registerDesignEditMcpTools(server, auth, { ownerId, onlySiteId }) {
  if (!isMcpDesignEditEnabled() || !isSiteDraftsEnabled()) return;

  const hasScope = (scope) => (auth.key?.scopes || []).includes(scope);

  server.registerTool(
    "update_hero_section",
    {
      description: "Update one hero section on the site draft (text fields and safe URLs only).",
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
        const data = await designEditService.updateHeroSection({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          sectionId,
          fields: fields || {},
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (err instanceof designEditService.DesignEditError && err.code === "not_found") {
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
    "update_social_links",
    {
      description: "Update top-level socialLinks on the site draft.",
      inputSchema: {
        siteId: z.string(),
        links: z.record(z.unknown()),
      },
    },
    async ({ siteId, links }) => {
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
        const data = await designEditService.updateSocialLinks({
          auth: { ...auth, authType: auth.authType || "api_key" },
          siteId,
          links: links || {},
          onlySiteId,
        });
        return { content: [{ type: "text", text: JSON.stringify(data) }] };
      } catch (err) {
        if (err instanceof designEditService.DesignEditError && err.code === "not_found") {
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
  registerDesignEditMcpTools,
};