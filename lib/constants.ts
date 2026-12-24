import categories from "../config/categories.json";
import cities from "../config/cities.json";

export const STAGES = ["new", "reviewed", "shortlisted", "contacted", "replied", "won", "lost"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  new: "New", reviewed: "Reviewed", shortlisted: "Shortlisted", contacted: "Contacted",
  replied: "Replied", won: "Won", lost: "Lost",
};

/** Best opportunity first. "none" was confirmed by a person or a forwarding address. "unlisted" means that the open data has
 *  no website and none was found at the likely addresses. */
export const SITE_STATUSES = ["none", "down", "outdated", "unlisted", "unchecked", "closed", "unclear", "ok"] as const;
export type SiteStatus = (typeof SITE_STATUSES)[number];
export const SITE_LABEL: Record<SiteStatus, string> = {
  none: "No website", down: "Website down", outdated: "Outdated", unlisted: "Probably no website",
  unchecked: "Not checked yet", closed: "Probably closed", unclear: "Can't confirm", ok: "Website fine",
};
/** Solid color, then the two ends of the gradient. The canvas map and the rings cannot read these from CSS. */
export const SITE_COLOR: Record<SiteStatus, [string, string, string]> = {
  none: ["#ffb81c", "#ff9500", "#ffe83b"], down: ["#ff5f57", "#ff4d5e", "#ff9a5c"], outdated: ["#d63bf0", "#8a2bff", "#ff2fd0"],
  unlisted: ["#5fe08a", "#17c9a0", "#b6f05a"], unchecked: ["#9288c4", "#7a70ad", "#a9a0d6"], closed: ["#6f6699", "#574e82", "#81779f"],
  unclear: ["#5b7fd6", "#3d5bb8", "#7ea6f0"], ok: ["#1fb8f5", "#16dcf0", "#3a6bff"],
};
/** Checked and worth a pitch. "unlisted" is worth one too, but nobody has confirmed that those businesses have no website. */
export const CONFIRMED: SiteStatus[] = ["none", "down", "outdated"];
export const LEAD_STATUSES: SiteStatus[] = [...CONFIRMED, "unlisted"];

/** Categories and cities are data: add one in config/, not here. */
export const SECTORS = categories.map((c) => c.key);
export const SECTOR_LABEL: Record<string, string> = Object.fromEntries(categories.map((c) => [c.key, c.label]));
export const CITY_NAMES = cities.map((c) => c.name);
export const CITY_MAP: Record<string, string> = Object.fromEntries(cities.map((c) => [c.name, c.map]));
