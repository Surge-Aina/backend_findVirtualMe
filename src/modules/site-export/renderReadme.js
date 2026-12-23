const { isCodeExportRobotsEnabled } = require("../../shared/config/codeExportRobots");

function legacyReadme(name) {
  return `${name} — static export
========================

This folder contains a standalone snapshot of your portfolio (HTML + CSS).

Self-hosting
------------
1. Upload index.html and styles.css to any static host (S3, Netlify, nginx, etc.).
2. Open index.html in a browser, or serve the folder over HTTP(S).
3. Relative asset paths in the HTML expect styles.css in the same directory.

Notes
-----
- Forms, bookings, and dynamic account features are not included in this export.
- Update content in FindVirtualMe and export again when you need a fresh copy.
`;
}

function robotsEnabledReadme(name) {
  return `${name} — static export
========================

This folder contains a standalone snapshot of your portfolio (index.html, styles.css, robots.txt).

Self-hosting
------------
1. Upload index.html, styles.css, and robots.txt to any static file host (Cloudflare Pages, Railway, or any static web host).
2. Open index.html in a browser, or serve the folder over HTTP(S).
3. Relative asset paths in the HTML expect styles.css in the same directory.

Notes
-----
- Forms, bookings, and dynamic account features are not included in this export.
- Update content in FindVirtualMe and export again when you need a fresh copy.
`;
}

function renderReadme({ title }) {
  const name = String(title || "Your site").trim() || "Your site";
  if (isCodeExportRobotsEnabled()) {
    return robotsEnabledReadme(name);
  }
  return legacyReadme(name);
}

module.exports = {
  renderReadme,
  legacyReadme,
};