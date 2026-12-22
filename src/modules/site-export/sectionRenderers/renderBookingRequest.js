const { text, attr, optionalHref, wrapSection } = require("./helpers");

function renderBookingRequest(data) {
  const heading = data.sectionTitle || data.title || "Request a time";
  let inner = `<h2>${text(heading)}</h2>`;
  const intro = data.intro || data.subtitle || data.description || "";
  if (intro) inner += `<p class="fvm-lead">${text(intro)}</p>`;

  const services = Array.isArray(data.services) ? data.services : [];
  if (services.length) {
    inner += `<h3>Services</h3><ul class="fvm-list">`;
    for (const entry of services) {
      const name = typeof entry === "string" ? entry : entry?.name;
      if (name) inner += `<li>${text(name)}</li>`;
    }
    inner += `</ul>`;
  }

  const noticeParts = [];
  if (data.minNoticeHours !== undefined && data.minNoticeHours !== null) {
    noticeParts.push(`Minimum notice: ${text(String(data.minNoticeHours))} hours`);
  }
  if (data.daysAheadMax !== undefined && data.daysAheadMax !== null) {
    noticeParts.push(`Book up to ${text(String(data.daysAheadMax))} days ahead`);
  }
  if (data.timezone) noticeParts.push(`Timezone: ${text(data.timezone)}`);
  if (noticeParts.length) {
    inner += `<p class="fvm-booking-notice">${noticeParts.join(" · ")}</p>`;
  }
  if (data.confirmationText) {
    inner += `<p class="fvm-booking-confirmation">${text(data.confirmationText)}</p>`;
  }

  const ctaUrl = optionalHref(data.ctaUrl || data.bookingUrl);
  if (ctaUrl) {
    const label = data.ctaLabel || data.cta || "Book online";
    inner += `<p><a class="fvm-cta" href="${attr(ctaUrl)}">${text(label)}</a></p>`;
  } else {
    inner += `<p class="fvm-booking-static">Booking requests are handled on the live site.</p>`;
  }

  return wrapSection("fvm-booking-request", inner);
}

module.exports = { renderBookingRequest };