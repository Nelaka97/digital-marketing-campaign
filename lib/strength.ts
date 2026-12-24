import type { Lead } from "../db/schema";

/** What the ranking looks at. "signs" counts the findings that show an old site, and "strength" is worked out in the database. */
export type Ranked = Pick<Lead, "siteStatus" | "phone" | "email" | "confidence" | "siteOf" | "active"> & { strength: number; signs: number; finding: string | null; institution: boolean };

export const grade = (l: Pick<Ranked, "strength">) => (l.strength >= 80 ? "Strong" : l.strength >= 54 ? "Good" : l.strength > 0 ? "Weak" : null);

/** One short line on why a lead ranks where it does. */
export function why(l: Ranked): string | null {
  if (!grade(l)) return null;
  const base = {
    none: "Has no website", down: "Its website does not work", unlisted: "No website found",
    outdated: l.signs > 1 ? `${l.signs} signs of an old site` : l.finding?.startsWith("Shares the website") ? "1 sign of an old site" : l.finding ?? "Old site",
  }[l.siteStatus as "none"];
  const reach = l.phone && l.email ? "phone and email" : l.phone ? "phone only" : l.email ? "email only" : "no contact details";
  return [base, reach, l.active ? "seen active" : l.active === false ? "no sign of activity" : l.siteStatus === "down" ? "check that it is still open" : (l.confidence ?? 1) < 0.7 ? "may be closed" : null, l.siteOf ? "branch of another lead" : null, l.institution ? "public body or association" : null].filter(Boolean).join(", ");
}
