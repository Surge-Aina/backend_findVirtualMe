function renderReadme({ title }) {
  const name = String(title || "Your site").trim() || "Your site";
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

module.exports = {
  renderReadme,
};