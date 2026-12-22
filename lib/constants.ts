export const STAGES = ["new", "reviewed", "shortlisted", "contacted", "replied", "won", "lost"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  new: "New", reviewed: "Reviewed", shortlisted: "Shortlisted", contacted: "Contacted",
  replied: "Replied", won: "Won", lost: "Lost",
};
export const SITE_STATUSES = ["none", "down", "outdated", "unchecked", "ok"] as const;
export type SiteStatus = (typeof SITE_STATUSES)[number];
export const SITE_LABEL: Record<SiteStatus, string> = {
  none: "No website found", down: "Website down", outdated: "Outdated",
  unchecked: "Not checked yet", ok: "Website fine",
};
