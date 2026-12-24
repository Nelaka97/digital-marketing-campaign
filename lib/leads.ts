import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { leads, siteChecks, stageEvents, type Lead } from "../db/schema";
import { CONFIRMED, SITE_STATUSES, type SiteStatus, type Stage } from "./constants";
import { checkSite, distinctive, findSite, fold, showsContact, sitePages, type Business, type SiteResult } from "./site-check";

export type Filters = { id?: number; q?: string; city?: string; sector?: string; site?: SiteStatus | "leads"; stage?: Stage };
export type Counts = { total: number; shown: number; city: Record<string, number>; sector: Record<string, number>; site: Record<string, number>; stage: Record<string, number> };
const MARKS = ["āčēģīķļņōŗšūžäöüõéáàèíóúñç", "acegiklnorsuzaouoeaaeiounc"];
/** Findings that show an old site, without the notes. */
export const signs = sql<number>`(select count(*)::int from unnest(${leads.findings}) f where f !~ '^(No description for|Shares the website|Opens only|The listed page|The map data|It shares its)')`;
/** Public bodies, churches and associations, told by the name or by an email at a city's or the state's domain. They rarely buy a website. */
export const institution = sql<boolean>`(
  (translate(lower(${leads.name}), ${MARKS[0]}, ${MARKS[1]}) ~ ${"\\m(biedriba|arodbiedriba|draudzes?|nodibinajums|pasvaldib\\w*|novada|kooperativs|ipasnieku|federacija|savieniba|valsts|kristig\\w*|evangel\\w*|luteran\\w*|katolu|labdarib\\w*|caritas|diakonij\\w*|(muzikas|makslas|sporta) skola|music school|art school|vidusskola|pamatskola|tehnikums|koledza|slimnica|informacijas centrs|tourist information)\\M"}
    and translate(lower(${leads.name}), ${MARKS[0]}, ${MARKS[1]}) !~ ${"\\m(sia|privat\\w*|private|yamaha|gramatnica)\\M"})
  or coalesce(lower(${leads.email}) ~ ${"@([a-z0-9-]+\\.)*(gov|riga|daugavpils|liepaja|jelgava|jurmala|ventspils|rezekne|valmiera|valmierasnovads|ogresnovads|jekabpils|salaspils|marupe|tukums|cesis|cesunovads|sigulda|kuldiga|kuldigasnovads|olaine|bauskasnovads|saldus|talsi)(\\.edu)?\\.lv$"}, false))`;
/** How good a lead is, from 0 to about 115. A site whose only fault is the missing secure connection may still look modern, so it
 *  ranks below one with several signs of age. Many businesses with a dead website have closed, so those rank high only once a person saw
 *  that the business is active. A business that is easy to reach and surely open goes first. A branch goes after its parent. */
export const strength = sql<number>`case when ${leads.siteStatus} not in ('none', 'down', 'outdated', 'unlisted') then 0 else greatest(1,
  case ${leads.siteStatus} when 'none' then 100 when 'down' then 60 when 'unlisted' then 35
    else case when ${signs} >= 3 then 90 when ${signs} = 2 then 80 when exists (select 1 from unnest(${leads.findings}) f where f like 'No secure connection%') then 40 else 65 end end
  + case when ${leads.phone} is null then 0 when ${leads.siteStatus} = 'unlisted' then 6 else 4 end
  + case when ${leads.email} is null then 0 when ${leads.siteStatus} = 'unlisted' then 6 else 4 end
  + case when ${leads.active} then case ${leads.siteStatus} when 'down' then 35 else 10 end when not ${leads.active} then -60
      when coalesce(${leads.confidence}, 1) >= 0.895 then 7 when coalesce(${leads.confidence}, 1) < 0.695 then -15 else 0 end
  + case when ${leads.siteStatus} = 'unlisted' and ${leads.facebook} is not null then 4 else 0 end
  + case when ${leads.siteOf} is not null then -25 else 0 end + case when ${institution} then -60 else 0 end
  + case when exists (select 1 from unnest(${leads.findings}) f where f like 'It shares its %' or f like '%Check whether this is a branch%') then -15 else 0 end) end`;
/** Between equally strong leads: seen active, more signs of an old site, more ways to reach them, then the surest and freshest map data. */
const ties = [sql`${leads.active} desc nulls last`, desc(sql`case when ${leads.siteStatus} = 'outdated' then ${signs} else 0 end`),
  desc(sql`num_nonnulls(${leads.phone}, ${leads.email}, ${leads.facebook})`), desc(sql`coalesce(${leads.confidence}, 0)`), desc(leads.branches), sql`${leads.sourceDate} desc nulls last`];
/** The order of the list and of the exported file. Businesses without a pitch follow in the order of the site_status enum. */
export const ranking = [desc(sql`strength`), leads.siteStatus, ...ties, asc(leads.name), asc(leads.id)];
/** What a list row and a board card show. The drawer loads the rest. */
const row = {
  id: leads.id, name: leads.name, sector: leads.sector, category: leads.category, city: leads.city, address: leads.address, lat: leads.lat, lng: leads.lng,
  phone: leads.phone, email: leads.email, website: leads.website, siteStatus: leads.siteStatus, stage: leads.stage, branches: leads.branches,
  confidence: leads.confidence, siteOf: leads.siteOf, active: leads.active, institution: institution.as("institution"), strength: strength.mapWith(Number).as("strength"), signs: signs.mapWith(Number).as("signs"),
  finding: sql<string | null>`${leads.findings}[1]`,
};
export type LeadRow = Pick<Lead, Exclude<keyof typeof row, "finding" | "strength" | "signs" | "institution">> & { finding: string | null; strength: number; signs: number; institution: boolean };

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Every word has to appear somewhere on the lead. Accents do not matter. */
function matches(q = ""): SQL | undefined {
  const words = plain(q).split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return undefined;
  const text = sql`translate(lower(concat_ws(' ', ${leads.name}, ${leads.category}, ${leads.city}, ${leads.address}, ${leads.phone}, ${leads.email}, ${leads.website}, ${leads.notes})), ${MARKS[0]}, ${MARKS[1]})`;
  return and(...words.map((w) => sql`position(${w} in ${text}) > 0`));
}
const where = (f: Filters) => and(
  f.id ? eq(leads.id, f.id) : undefined, matches(f.q), f.city ? eq(leads.city, f.city) : undefined, f.sector ? eq(leads.sector, f.sector) : undefined,
  f.site === "leads" ? inArray(leads.siteStatus, CONFIRMED) : f.site ? eq(leads.siteStatus, f.site) : undefined, f.stage ? eq(leads.stage, f.stage) : undefined,
);

/** Best opportunity first. */
export const listLeads = (f: Filters, limit: number, offset = 0): Promise<LeadRow[]> =>
  db.select(row).from(leads).where(where(f))
    .orderBy(...ranking).limit(limit).offset(offset);

/** [id, lat, lng, position in SITE_STATUSES] for each lead on the map. Arrays keep thousands of pins small. */
export async function listPins(f: Filters): Promise<[number, number, number, number][]> {
  const pins = await db.select({ id: leads.id, lat: leads.lat, lng: leads.lng, s: leads.siteStatus }).from(leads)
    .where(and(where(f), sql`${leads.lat} is not null and ${leads.lng} is not null`));
  return pins.map((p) => [p.id, p.lat!, p.lng!, SITE_STATUSES.indexOf(p.s)]);
}

/** How many leads each filter choice would show, given the other filters. */
export async function countLeads(f: Filters): Promise<Counts> {
  const cells = await db.select({ city: leads.city, sector: leads.sector, site: leads.siteStatus, stage: leads.stage, n: sql<number>`count(*)::int` })
    .from(leads).where(matches(f.q)).groupBy(leads.city, leads.sector, leads.siteStatus, leads.stage);
  const out: Counts = { total: 0, shown: 0, city: {}, sector: {}, site: {}, stage: {} };
  for (const c of cells) {
    const ok = {
      city: !f.city || c.city === f.city, sector: !f.sector || c.sector === f.sector, stage: !f.stage || c.stage === f.stage,
      site: !f.site || (f.site === "leads" ? CONFIRMED.includes(c.site) : c.site === f.site),
    };
    const facets = ["city", "sector", "site", "stage"] as const;
    for (const k of facets) if (c[k] && facets.every((o) => o === k || ok[o])) out[k][c[k]] = (out[k][c[k]] ?? 0) + c.n;
    if (facets.every((o) => ok[o])) out.shown += c.n;
    out.total += c.n;
  }
  return out;
}

export async function getLead(id: number) {
  const [found] = await db.select({ lead: leads, finding: row.finding, strength: row.strength, signs: row.signs, institution: row.institution }).from(leads).where(eq(leads.id, id));
  if (!found) return null;
  const { lead, ...rank } = found;
  return { lead: { ...lead, ...rank }, history: await db.select().from(stageEvents).where(eq(stageEvents.leadId, id)).orderBy(asc(stageEvents.id)) };
}

export async function moveStage(id: number, to: Stage) {
  await db.transaction(async (tx) => {
    const [lead] = await tx.select({ stage: leads.stage }).from(leads).where(eq(leads.id, id)).for("update");
    if (!lead) throw new Error("This lead was deleted");
    if (lead.stage === to) return;
    await tx.update(leads).set({ stage: to }).where(eq(leads.id, id));
    await tx.insert(stageEvents).values({ leadId: id, from: lead.stage, to });
  });
}

export type LeadValues = Pick<Lead, "name" | "sector" | "category" | "city" | "address" | "phone" | "email" | "website" | "facebook" | "notes" | "siteStatus" | "active" | "activity">;

/** Saves the lead form. A new website address clears the old verdict, unless the person picked a status in the same save.
 *  A picked status is the person's own verdict, and picking "Not checked yet" hands the lead back to the checker. */
export async function updateLead(id: number, values: LeadValues) {
  await db.transaction(async (tx) => {
    const [old] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
    if (!old) throw new Error("This lead was deleted");
    const moved = old.website !== values.website;
    const picked = old.siteStatus !== values.siteStatus;
    await tx.update(leads).set({
      ...values,
      ...(moved && { findings: [], siteCheckedAt: null, websiteGuessed: false, siteOf: null, siteByHand: false, siteStatus: picked ? values.siteStatus : "unchecked" as const }),
      ...(picked && { siteByHand: values.siteStatus !== "unchecked" }),
      ...(picked && values.siteStatus === "unchecked" && { findings: [], siteCheckedAt: null }),
    }).where(eq(leads.id, id));
  });
  await followSite(id);
}

const HOUR = 3_600_000;
/** The map data doubts that these are still open, so a dead website on top of that points to a closed business. */
const DOUBTFUL = 0.6;
export type CheckOutcome = SiteResult & { kept: boolean };

/** Opens the lead's website and stores the result. A check that could not finish never replaces an earlier verdict, and no
 *  check replaces a verdict that a person set. A failing site needs several checks, an hour apart, before it counts as down. */
export async function runSiteCheck(id: number, check: (url: string, business: Business) => Promise<SiteResult> = checkSite): Promise<CheckOutcome | null> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (!lead?.website) return null;
  if (lead.siteOf) return runSiteCheck(lead.siteOf, check);
  const r = await check(lead.website, lead);
  if (r.offline) return { ...r, kept: true };
  const outcome = await db.transaction(async (tx) => {
    const [now] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
    if (!now || now.website !== lead.website) return null;
    const domain = lead.website!.replace(/^https?:\/\//, "");
    let { status, findings } = r;
    if (status === "unchecked" && r.settle) {
      const past = await tx.select().from(siteChecks).where(eq(siteChecks.leadId, id)).orderBy(desc(siteChecks.id));
      let last = Date.now(), fails = 1;
      for (const c of past) {
        if (c.status !== "unchecked" && c.status !== "down") break;
        if (last - c.checkedAt.getTime() >= HOUR) { fails++; last = c.checkedAt.getTime(); }
      }
      if (fails >= r.settle.checks) { status = r.settle.status; findings = [...findings, `Failed on ${fails} checks at least an hour apart`]; }
    }
    if (status === "down" && !now.websiteGuessed && now.confidence !== null && now.confidence < DOUBTFUL) {
      status = "closed"; findings = [...findings, "The map data also doubts that the business is still open"];
    }
    await tx.insert(siteChecks).values({ leadId: id, status: r.status, httpStatus: r.httpStatus, finalUrl: r.finalUrl, findings: r.findings });
    const kept = now.siteByHand || (status === "unchecked" && now.siteStatus !== "unchecked");
    if (kept) return { ...r, status, findings, kept };
    // A guessed address only counts when a working page there belongs to this business.
    let website: string | null = now.website;
    const shut = !!r.refused; // it answers, but nobody could read it
    if (now.websiteGuessed && status !== "unchecked" && !shut && !((status === "ok" || status === "outdated") && r.mentions)) {
      website = null;
      findings = [!r.settle && (status === "ok" || status === "outdated" || status === "unclear") ? `No website listed. Its email is at ${domain}, which is a site that does not mention it` : `No website listed, and its email domain ${domain} has no working website`];
      status = "unlisted";
    }
    await tx.update(leads).set({ siteStatus: status, findings, website, websiteGuessed: now.websiteGuessed && status === "unchecked", siteCheckedAt: new Date() }).where(eq(leads.id, id));
    return { ...r, status, findings, kept };
  });
  await followSite(id);
  return outcome?.status === "unlisted" && !outcome.kept ? (await joinBranch(id)) ?? outcome : outcome;
}

/** Gives the branches of a business the verdict of the website they share. A verdict that a person set stays. */
export const followSite = (id: number) => db.execute(sql`update leads b set website = p.website, site_checked_at = p.site_checked_at, updated_at = now(),
  site_status = case when p.site_status = 'closed' then 'unclear'::site_status else p.site_status end, findings = array_prepend(b.findings[1], p.findings)
  from leads p where p.id = ${id} and b.site_of = p.id and not b.site_by_hand`);

const FREE_MAIL = /^(gmail|googlemail|inbox|yahoo|hotmail|outlook|live|icloud|me|mail|one|apollo|e-?apollo|tvnet|delfi|yandex|ya|rambler|bk|list|msn|aol|proton(mail)?|gmx|latnet|btv|e-?pasts|navigator|parks|balticom|baltcom|lattelecom|tet|ngn)\.[a-z.]+$/;
const hostOf = (site: string) => { try { return new URL(/^https?:/i.test(site) ? site : `https://${site}`).hostname.replace(/^www\./, ""); } catch { return ""; } };

type Kin = Pick<Lead, "id" | "name" | "website" | "email" | "phone" | "sector" | "city">;
/** Finds the lead whose website also covers this one. A shared contact needs a related name, because one owner can run two different
 *  businesses. A related name needs a shared contact, a page that lists this place, or the very name in the same city and category. */
export async function findParent(lead: Lead, pages: typeof sitePages = sitePages): Promise<{ parent?: Kin; why?: string; hint?: string }> {
  const words = distinctive(lead.name), domain = lead.email?.toLowerCase().split("@")[1] ?? "", own = domain && !FREE_MAIL.test(domain) ? domain : null;
  const name = sql`translate(lower(${leads.name}), ${MARKS[0]}, ${MARKS[1]})`;
  const kin: Kin[] = await db.select({ id: leads.id, name: leads.name, website: leads.website, email: leads.email, phone: leads.phone, sector: leads.sector, city: leads.city }).from(leads)
    .where(and(isNotNull(leads.website), eq(leads.websiteGuessed, false), isNull(leads.siteOf), ne(leads.id, lead.id), notInArray(leads.siteStatus, ["none", "unlisted", "closed"]),
      or(lead.phone ? eq(leads.phone, lead.phone) : undefined, lead.email ? eq(sql`lower(${leads.email})`, lead.email.toLowerCase()) : undefined,
        own ? sql`position(${own} in lower(${leads.website})) > 0` : undefined, ...words.map((w) => sql`position(${w} in ${name}) > 0`)))).orderBy(asc(leads.id));
  const named = kin.filter((k) => { const core = distinctive(k.name); return core.length > 0 && core.every((w) => words.includes(w)); });
  const squeezed = fold(lead.name).replace(/[^\p{L}\p{N}]/gu, ""), label = (k: Kin) => hostOf(k.website!).split(".")[0].replace(/-/g, "");
  const alike = (k: Kin) => named.includes(k) || [label(k), distinctive(k.name).join("")].some((x) => x.length > 3 && squeezed.includes(x));
  const at = own ? kin.filter((k) => hostOf(k.website!) === own) : [], email = kin.filter((k) => lead.email && k.email?.toLowerCase() === lead.email.toLowerCase()), phone = kin.filter((k) => lead.phone && k.phone === lead.phone);
  // In another category a single shared word is not enough.
  const related = (k: Kin) => alike(k) || ((k.sector === lead.sector || at.includes(k)) && distinctive(k.name).some((w) => words.includes(w)));
  const sure = (list: Kin[], why: string) => { const fit = list.filter(related); return fit.length ? { parent: fit.find((k) => k.city === lead.city) ?? fit[0], why } : null; };
  const proof = sure(at, "its email is at that website") ?? sure(email, "same email") ?? sure(phone, "same phone");
  if (proof) return proof;
  // A name that many websites carry is an ordinary word.
  const sites = [...new Map(named.map((k) => [hostOf(k.website!), k])).values()];
  if (sites.length <= 4) for (const k of sites) if (showsContact(await pages(k.website!).catch(() => ""), k.sector === lead.sector ? lead : { ...lead, address: null })) return { parent: k, why: "that website lists this place" };
  const twin = sites.length === 1 && sites[0].sector === lead.sector && label(sites[0]) === distinctive(sites[0].name).join("") ? sites[0] : undefined;
  if (twin && twin.city === lead.city && label(twin).length >= 6 && squeezed.startsWith(label(twin))) return { parent: twin, why: "same name, city and category" };
  const other = phone[0] ?? email[0] ?? at[0];
  if (other) return { hint: `It shares its ${phone[0] ? "phone" : email[0] ? "email" : "email domain"} with ${other.name}, which has the website ${hostOf(other.website!)}` };
  return twin ? { hint: `${twin.name} has the website ${hostOf(twin.website!)}. Check whether this is a branch of it` } : {};
}

/** Before a lead counts as having no website, looks for the lead that it is a branch of. */
export async function joinBranch(id: number, pages?: typeof sitePages): Promise<CheckOutcome | null> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (!lead || lead.website || lead.siteByHand || lead.siteStatus !== "unlisted") return null;
  const { parent, why, hint } = await findParent(lead, pages);
  const untouched = and(eq(leads.id, id), isNull(leads.website), eq(leads.siteByHand, false));
  if (parent) {
    await db.update(leads).set({ siteOf: parent.id, findings: [`Shares the website of ${parent.name} (${why})`] }).where(untouched);
    await followSite(parent.id);
  } else if (hint) await db.update(leads).set({ findings: [...lead.findings.filter((f) => f !== hint), hint] }).where(untouched);
  else return null;
  const [now] = await db.select().from(leads).where(eq(leads.id, id));
  return { status: now.siteStatus, findings: now.findings, httpStatus: null, finalUrl: null, kept: false };
}

/** Tries the likely addresses of a lead without a website. Finds one: it is checked like any other. Finds none: says how far that was confirmed. */
export async function runSiteSearch(id: number, find: typeof findSite = findSite, check?: (url: string, business: Business) => Promise<SiteResult>): Promise<CheckOutcome | null> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (!lead || lead.website || !["unlisted", "unchecked"].includes(lead.siteStatus) || lead.siteByHand) return null;
  const untouched = and(isNull(leads.website), eq(leads.siteByHand, false)); // the search takes a while, and the lead may be edited meanwhile
  const { website, tried, offline } = await find(lead);
  if (offline) return { status: "unlisted", findings: [], httpStatus: null, finalUrl: null, offline, kept: true };
  if (website) {
    await db.update(leads).set({ website, siteStatus: "unchecked", findings: [], siteCheckedAt: null }).where(and(eq(leads.id, id), untouched));
    return runSiteCheck(id, check);
  }
  const note = tried.length ? `No website in the open data, and none with its phone or email at ${tried.slice(0, 3).join(", ")}` : "No website in the open data";
  const findings = [...lead.findings.filter((f) => !f.startsWith("No website in the open data")), note];
  await db.update(leads).set({ siteStatus: "unlisted", findings, siteCheckedAt: new Date() }).where(and(eq(leads.id, id), untouched));
  return (await joinBranch(id)) ?? { status: "unlisted", findings, httpStatus: null, finalUrl: null, kept: false };
}

