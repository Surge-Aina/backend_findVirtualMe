// Vendored from uppointme/shared-admin @ c042b6b — bundles module specs to JSON (optional; requires @redocly/cli).
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist");
mkdirSync(out, { recursive: true });
const modules = readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(root, d.name, "openapi.yaml")))
  .map((d) => d.name);
const bin = join(root, "..", "..", "..", "..", "node_modules", ".bin", "redocly");
for (const m of modules) {
  execFileSync(
    bin,
    ["bundle", join(root, m, "openapi.yaml"), "--dereferenced", "--ext", "json", "-o", join(out, `${m}.json`)],
    { stdio: "inherit", cwd: root }
  );
}
console.log(`bundled: ${modules.join(", ")}`);