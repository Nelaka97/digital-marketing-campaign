import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { Parser } from "htmlparser2";
import type { SiteStatus } from "./constants";

export type SiteResult = {
  status: SiteStatus; findings: string[]; httpStatus: number | null; finalUrl: string | null;
  /** One failure is not proof. This is the verdict for a site that failed on "checks" checks in a row, at least an hour apart. */
  settle?: { status: SiteStatus; checks: number };
  /** This machine has no working connection, so the result says nothing about the site. */
  offline?: boolean;
  /** The page shows the business's name, phone or email. */
  mentions?: boolean;
  /** The site answers but turns automatic visits away, so nobody has read it. */
  refused?: boolean;
};
/** What is known about the business. It tells its own page from one that took over the address. */
export type Business = { name: string; phone: string | null; email: string | null };
const REFUSES = "The site is online but refuses automatic checks, so its age could not be judged";
type Verdict = Pick<SiteResult, "status" | "findings" | "settle" | "offline" | "mentions" | "refused">;

const TIMEOUT = 15_000;
const MAX_BYTES = 6_000_000;
/** When a page this long breaks off, the part that arrived is enough to judge it. */
const ENOUGH_BYTES = 2_000_000;

/** The parts of a page that the scoring looks at. */
function read(html: string) {
  const tags: { name: string; attrs: Record<string, string> }[] = [];
  const open: string[] = [];
  let title = "", text = "", script = "";
  const parser = new Parser({
    onopentag(name, attrs) { tags.push({ name, attrs }); open.push(name); },
    onclosetag(name) { const i = open.lastIndexOf(name); if (i >= 0) open.splice(i); },
    ontext(t) {
      const tag = open.at(-1);
      if (tag === "script") script += t;
      else if (tag === "title" && !open.includes("svg")) title += t;
      else if (tag !== "style" && !open.includes("noscript")) text += ` ${t}`;
    },
  });
  parser.end(html);
  const meta = (name: string) => tags.find((t) => t.name === "meta" && t.attrs.name?.toLowerCase() === name)?.attrs.content;
  return { tags, meta, script, title: title.trim(), text: text.replace(/\s+/g, " ").trim() };
}

/** Where a page with nothing on it sends the visitor by script or meta refresh. */
export function scriptedRedirect(html: string): string | null {
  const page = read(html);
  if (page.text.length > 200) return null;
  const refresh = page.tags.find((t) => t.name === "meta" && t.attrs["http-equiv"]?.toLowerCase() === "refresh")?.attrs.content;
  return /url\s*=\s*['"]?([^'"\s;]+)/i.exec(refresh ?? "")?.[1]
    ?? /\blocation(?:\.href)?\s*=\s*["']([^"']+)["']/.exec(page.script)?.[1]
    ?? /\blocation\.(?:replace|assign)\(\s*["']([^"']+)["']/.exec(page.script)?.[1] ?? null;
}

/** Some addresses need no page: they forward to a social profile or a domain seller. */
export function knownDestination(host: string): { status: SiteStatus; findings: string[] } | null {
  const on = (list: string) => list.split(" ").some((d) => host === d || host.endsWith(`.${d}`));
  if (on("facebook.com instagram.com linktr.ee wolt.com tripadvisor.com booking.com fresha.com wa.me youtube.com tiktok.com draugiem.lv")) return { status: "none", findings: [`The address only forwards to ${host.replace(/^www\./, "")}`] };
  if (on("fruits.co sedo.com sedoparking.com dan.com afternic.com hugedomains.com parkingcrew.net bodis.com above.com domainmarket.com buydomains.com expireddomains.com undeveloped.com")) return { status: "down", findings: ["The domain is for sale"] };
  return null;
}

export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Words that many businesses share, so finding one on a page proves nothing. */
const COMMON = new Set(("kafejnica restorans bistro bars salons studija centrs klinika serviss autoserviss birojs grupa group skaistumkopsanas zobarstniecibas zobarstnieciba "
  + "viesnica hotel hostel apartments restaurant cafe coffee beauty studio salon clinic service center latvia latvija riga rigas jurmala jurmalas liepaja liepajas jelgava jelgavas daugavpils "
  + "privatprakse prakse veikals ziedu ziedi frizetava masaza fitness sporta klubs auto dental pizza kebab sushi house nams iela the and par sia "
  + "veterinara veterinarija veterinary zooveikals aptieka masazas slimnica poliklinika imanta imantas purvciems plavnieki ziepniekkalns agenskalns jugla teika mezciems kengarags zolitude "
  + "bolderaja sarkandaugava vecmilgravis akropole origo alfa spice veselibas gimenes arsta arsts arstu prakses masazas ednica picerija pirts pirtis nagu manikirs matu mebelu remonts riepas riepu carwash fizioterapijas barbershop massage").split(" "));

/** Does the page show the phone, the email, or the distinctive part of the name? */
export function mentionsBusiness(html: string, business: Business) {
  const digits = business.phone?.replace(/\D/g, "").slice(-8);
  if (digits?.length === 8 && new RegExp([...digits].join("(?:[\\s()./\\-\\u2013\\u00a0]|&nbsp;|&#160;)*")).test(html)) return true;
  if (business.email && html.toLowerCase().includes(business.email.toLowerCase())) return true;
  const page = fold(html);
  const words = (fold(business.name).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 3 && !COMMON.has(w));
  return words.length > 0 && words.filter((w) => page.includes(w)).length >= Math.min(2, words.length);
}

const FOR_SALE = /domain (name )?(is |may be )?for sale|buy this domain|domain (is )?parked|parked (free|domain)|domēns ir (brīvs|pārdod)|this domain (has expired|is registered|name has expired)|account (has been )?suspended|index of \//i;
const DEFAULT_PAGE = /(apache2?|nginx|plesk|cpanel|iis|centos|litespeed).{0,40}(default|welcome|test page|it works)|welcome to nginx|^\s*it works!|(isn't|is not|not) connected to a (website|site)|default web ?(site )?page|site not found|website (is )?(expired|unavailable)|web hosting by|domēns (ir )?(reģistrēts|novietots|nav piesaistīts)|this site can.t be reached/i;
const UNFINISHED = /under construction|coming soon|(mājas)?lapa (tiek|ir) (izstrād|veidot|gatavot|būvēt)|lapa izstrādes stadijā|drīzumā (būs|šeit)|сайт (находится )?в разработке/i;
const SPAM = /\b(casino|kazino|казино|slots?|gacor|judi|togel|sbobet|betting|bet365|1xbet|bahis|maxwin|pin-?up|jackpot|roulette|blackjack|viagra|cialis|porn|escort|sportsbook|baccarat|situs)\b/gi;
const LOCAL = /latvi|латви|riga\b|rīg|рига|\+?371[\s\d(]|jūrmal|liepāj|jelgav|daugavpil|\biela\b|\.lv\b/i;

const ROBOT_TITLE = /^\s*(just a moment|attention required|one moment, please|checking your browser|security (check|verification)|access denied|robot check|bot verification|are you (a )?(human|robot)|making sure you.re not a bot|ddos-guard|sucuri website firewall|captcha)/i;
const ROBOT_TEXT = /checking (if the site connection is secure|your browser)|verify(ing)? (that )?you are (a |not a )?(human|robot|bot)|making sure you.re not a bot|enable javascript and cookies to continue|solve the (equation|captcha|puzzle)|prove (that )?you are (human|not a robot)|protected by anubis|unusual traffic|pierād\S* ,?ka (neesat|esat)/i;
/** A page that only asks whether the visitor is a robot. It is not the site, and the checker does not try to get past it. */
export function robotCheck(html: string, url: string): Verdict | null {
  const { title, text } = read(html);
  const asks = /\/sgcaptcha|\/cdn-cgi\/challenge/.test(url) || /_cf_chl_opt|\/\.within\.website\/x\/cmd\/anubis|\/\.well-known\/sgcaptcha/.test(html)
    || (text.length < 1200 && (ROBOT_TITLE.test(title) || ROBOT_TEXT.test(`${title} ${text}`)));
  return asks ? { status: "unclear", findings: [REFUSES], refused: true } : null;
}

/** An address that no longer shows the business: for sale, a server's empty page, or a spam site. A page that merely mentions
 *  neither the business nor Latvia may still be theirs, such as an international brand's, so a person has to look at it. */
function takenOver(html: string, finalUrl: string, title: string, description: string, text: string, unfinished: boolean, business?: Business): Verdict | null {
  const down = (finding: string): Verdict => ({ status: "down", findings: [finding] });
  const unclear = (finding: string): Verdict => ({ status: "unclear", findings: [finding] });
  const top = `${title} ${description} ${text.slice(0, 1500)}`;
  if (FOR_SALE.test(top)) return down("The address shows a parked, suspended or empty page");
  if (text.length < 1500 && DEFAULT_PAGE.test(top)) return down("The address shows only the hosting company's empty page");
  if (!business || unfinished || mentionsBusiness(html, business)) return null;
  const spam = (s: string) => new Set((s.match(SPAM) ?? []).map((w) => w.toLowerCase())).size;
  if (spam(`${title} ${description}`) >= 2 || spam(`${top} ${text.slice(1500, 6000)}`) >= 3) return down("The domain has been taken over by a gambling or spam site");
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const foreign = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Arabic}\p{Script=Hangul}]/gu)?.length ?? 0;
  if (letters > 100 && foreign / letters > 0.25) return unclear("The site is in another language and does not mention the business, so the domain may have changed hands");
  const others = html.replaceAll(new URL(finalUrl).hostname.replace(/^www\./, ""), ""); // its own address says nothing
  if (text.length > 600 && !LOCAL.test(others)) return unclear("The site mentions neither the business nor Latvia, so the domain may have changed hands");
  return null;
}

/** Scores a home page. Two points or more means it is worth offering a redesign. */
export function analyse(html: string, finalUrl: string, year = new Date().getFullYear(), business?: Business): Verdict {
  const { tags, meta, title, text } = read(html);
  const has = (...names: string[]) => tags.some((t) => names.includes(t.name));
  const scripts = tags.filter((t) => t.name === "script" && t.attrs.src).map((t) => t.attrs.src).join("\n");
  const findings: string[] = [];
  let score = 0;
  const hit = (points: number, text: string) => { score += points; findings.push(text); };

  const robots = robotCheck(html, finalUrl);
  if (robots) return robots;
  const unfinished = UNFINISHED.test(title) || (text.length < 600 && UNFINISHED.test(text));
  const taken = takenOver(html, finalUrl, title, meta("description") ?? "", text, unfinished, business);
  if (taken) return taken;
  if (unfinished) hit(2, "Shows only an \"under construction\" page");

  if (finalUrl.startsWith("http:")) hit(2, "No secure connection, so browsers mark it as Not secure");
  if (meta("viewport") === undefined) hit(2, "Not set up for phone screens");
  if (tags.some((t) => ["embed", "object", "param"].includes(t.name) && /\.swf\b/i.test(`${t.attrs.src} ${t.attrs.data} ${t.attrs.value}`))) hit(2, "Uses Flash, which no browser runs any more");
  if (has("font", "center", "marquee", "frameset")) hit(1, "Built with HTML tags that were retired years ago");

  const years = [...text.matchAll(/(?:©|\(c\)|copyright)[^0-9]{0,40}((?:19|20)\d\d)(?:\s*[-–—]\s*((?:19|20)\d\d))?/gi)].map((m) => Number(m[2] ?? m[1]));
  const last = Math.max(...years);
  if (years.length && last <= year - 3) hit(1, `Copyright line still says ${last}`);

  const generator = meta("generator") ?? "";
  const wp = /WordPress (\d+)/.exec(generator);
  if ((wp && Number(wp[1]) < 6) || /Joomla! (1|2|3)\b|FrontPage|Dreamweaver/i.test(generator)) hit(1, `Runs on old software (${generator.slice(0, 60)})`);
  if (/jquery[-.\/]?(?:min-)?1\.\d/i.test(scripts)) hit(1, "Uses a JavaScript library from before 2016");

  if (text.length < 150 && !scripts) hit(1, "The home page is almost empty");
  // Useful in a pitch, but too common to call a site outdated on its own.
  if (!meta("description")?.trim()) findings.push("No description for Google results");
  return { status: score >= 2 ? "outdated" : "ok", findings, ...(business && { mentions: unfinished || mentionsBusiness(html, business) }) };
}

const privateNets = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const)
  privateNets.addSubnet(net, bits);
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10]] as const) privateNets.addSubnet(net, bits, "ipv6");

export class RefusedAddress extends Error {}

/** Leads can hold any typed address, so keep the checker away from this machine and its network. */
async function assertPublic(url: URL) {
  if (!/^https?:$/.test(url.protocol)) throw new RefusedAddress("Only web addresses can be checked");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!isIP(host) && !host.includes(".")) throw new RefusedAddress("Not a public address");
  const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true }).catch(() => []);
  if (found.some((a) => privateNets.check(a.address, a.family === 6 ? "ipv6" : "ipv4"))) throw new RefusedAddress("Not a public address");
}

/** Older Latvian sites often use windows-1257 instead of UTF-8. */
function decode(bytes: Buffer, type: string | null) {
  const label = /charset=["']?([\w-]+)/i.exec(`${type} ${bytes.subarray(0, 2048).toString("latin1")}`)?.[1];
  try { return new TextDecoder(label ?? "utf-8").decode(bytes); } catch { return bytes.toString("utf8"); }
}

/** The cookies of one visit. Some sites set a cookie, forward to the same address and look for it there. */
function cookieJar() {
  const jar = new Map<string, { pair: string; host: string; wide: boolean; secure: boolean }>();
  return {
    store(url: URL, headers: Headers) {
      for (const line of headers.getSetCookie()) {
        const [pair, ...rest] = line.split(";").map((x) => x.trim()), name = pair.split("=")[0];
        const attrs = new Map(rest.map((x) => { const i = x.indexOf("="); return i < 0 ? [x.toLowerCase(), ""] : [x.slice(0, i).trim().toLowerCase(), x.slice(i + 1).trim()]; }));
        const host = attrs.get("domain")?.replace(/^\./, "").toLowerCase() || url.hostname;
        if (!name || !pair.includes("=") || !host.includes(".") || (host !== url.hostname && !url.hostname.endsWith(`.${host}`))) continue;
        const over = attrs.has("max-age") ? Number(attrs.get("max-age")) <= 0 : Date.parse(attrs.get("expires") ?? "") <= Date.now();
        if (over) jar.delete(`${host} ${name}`);
        else jar.set(`${host} ${name}`, { pair, host, wide: !!attrs.get("domain"), secure: attrs.has("secure") });
      }
    },
    /** What a browser would send to this address. */
    header: (url: URL) => [...jar.values()].filter((c) => (c.host === url.hostname || (c.wide && url.hostname.endsWith(`.${c.host}`))) && (!c.secure || url.protocol === "https:")).map((c) => c.pair).join("; "),
  };
}

async function get(start: string) {
  const signal = AbortSignal.timeout(TIMEOUT), cookies = cookieJar(), seen = new Set<string>();
  let url = new URL(start);
  for (let hop = 0; hop < 10; hop++) {
    const known = hop > 0 ? knownDestination(url.hostname) : null;
    if (known) return { status: null, url: url.href, html: "", known };
    await assertPublic(url);
    const cookie = cookies.header(url), visit = `${url.href} ${cookie}`;
    if (seen.has(visit)) break; // the same question gets the same answer
    seen.add(visit);
    const res = await fetch(url, { redirect: "manual", signal, headers: { "user-agent": "Mozilla/5.0 (compatible; website-check)", accept: "text/html", "accept-language": "lv,en;q=0.8", ...(cookie && { cookie }) } });
    cookies.store(url, res.headers);
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) { await res.body?.cancel(); url = new URL(next, url); continue; }
    const chunks: Uint8Array[] = [];
    let size = 0;
    try { if (res.body) for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) { chunks.push(c); if ((size += c.length) > MAX_BYTES) break; } }
    catch (e) { if (size < ENOUGH_BYTES) throw e; }
    const html = decode(Buffer.concat(chunks), res.headers.get("content-type"));
    const jump = res.ok && !robotCheck(html, url.href) ? scriptedRedirect(html) : null;
    const target = jump && URL.canParse(jump, url) ? new URL(jump, url) : null;
    if (target && target.href !== url.href) { url = target; continue; }
    return { status: res.status, url: url.href, html, known: null };
  }
  throw new Error("Too many redirects");
}

export function errorCode(e: unknown): string {
  let x = e as { code?: string; name?: string; message?: string; cause?: unknown } | undefined;
  while (x?.cause) x = x.cause as typeof x;
  return `${x?.code ?? ""} ${x?.name ?? ""} ${x?.message ?? ""}`;
}

/** Asks a public DNS server, because one failed lookup can be our own network's. */
export type Lookup = "gone" | "exists" | "unclear" | "offline";
async function publicLookup(host: string): Promise<Lookup> {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(host)}&type=A`, { signal: AbortSignal.timeout(8000) });
      const { Status, Answer } = await r.json() as { Status: number; Answer?: { type: number }[] };
      if (Status === 3 || (Status === 0 && !Answer?.some((a) => a.type === 1))) return "gone";
      return Status === 0 ? "exists" : "unclear";
    } catch {}
  }
  return "offline";
}

let probe = { at: 0, ok: Promise.resolve(true) };
/** Is this machine online? Asked at most every ten seconds. */
export function online() {
  if (Date.now() - probe.at > 10_000) probe = { at: Date.now(), ok: publicLookup("dns.google").then((r) => r === "exists") };
  return probe.ok;
}

/** Turns failed attempts into a status. Trouble that may pass, or may be our own network's fault, stays "unchecked". */
export function classifyFailure(errors: string[], dns: Lookup | null = null): Verdict {
  const all = errors.join("\n");
  const wait = (finding: string, checks: number, status: SiteStatus = "down"): Verdict => ({ status: "unchecked", findings: [finding], settle: { status, checks } });
  if (dns === "offline" || /proxy|tunnel|ENETUNREACH|ENETDOWN|EAI_AGAIN/i.test(all)) return { status: "unchecked", findings: ["Could not be checked from this network"], offline: true };
  if (/Too many redirects/.test(all)) return wait("The site keeps forwarding in a circle", 3, "unclear"); // it answers, so it is not down
  if (dns === "gone") return wait("The domain does not lead anywhere", 2);
  if (/ENOTFOUND/.test(all) && !/CERT|certificate|ALTNAME|ECONN|HTTP \d|timeout|abort/i.test(all)) return wait("The domain has a fault in its settings, so the site cannot be found", 3);
  if (/CERT|certificate|SELF_SIGNED|ALTNAME/i.test(all)) return wait("Browsers block it with a security certificate warning", 2);
  const http = /HTTP (\d+)/.exec(all)?.[1];
  if (http && /^(502|503|504|52\d)$/.test(http)) return wait(`The site is unavailable (error ${http})`, 3);
  if (http) return wait(`The home page returns error ${http}`, 2);
  if (/ECONNREFUSED/i.test(all) && !/ECONNRESET|timeout|abort/i.test(all)) return wait("The server refuses connections", 2);
  if (/timeout|abort/i.test(all)) return wait("The server does not answer", 3);
  if (/ECONNRESET|socket|EPROTO|SSL|TLS/i.test(all)) return wait("The server breaks off the connection", 3, "unclear");
  return wait("The check failed for an unknown reason", 3, "unclear");
}

/** The part of a host name that is registered, such as a.lv in shop.a.lv. */
const domainOf = (host: string) => host.split(".").slice(/\.(com?|org|net)\.\w\w$/.test(host) ? -3 : -2).join(".");
const twin = (host: string) => (host.startsWith("www.") ? host.slice(4) : `www.${host}`);

/** Opens a site the way a visitor might: https, then with or without www, then http, then its front page if a listed subpage is gone. */
export async function checkSite(address: string, business?: Business, again = false): Promise<SiteResult> {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`); }
  catch { return { status: "unlisted", findings: ["The listed website address is not valid"], httpStatus: null, finalUrl: null }; }
  const at = (scheme: string, host: string, path = true) => { const v = new URL(u); v.protocol = scheme; v.hostname = host; if (!path) { v.pathname = "/"; v.search = ""; } return v.href; };
  const host = u.hostname, other = isIP(host) || (!host.startsWith("www.") && host !== domainOf(host)) ? host : twin(host); // name.mozello.lv has no www
  const deep = u.pathname !== "/";
  const tries = [...new Set([at("https:", host), at("https:", other), at("http:", host), at("http:", other), ...(deep ? [at("https:", host, false), at("http:", host, false)] : [])])];
  const errors: string[] = [];
  let httpStatus: number | null = null, slow = 0, forward: SiteResult | null = null;
  for (const url of tries) {
    if (slow >= 2) break;
    if (forward && new URL(url).pathname !== "/") continue; // the listed page leads to a profile, so only the front page is left to see
    try {
      const r = await get(url);
      const base = { httpStatus: r.status, finalUrl: r.url };
      if (r.known || r.status === null) {
        const known: SiteResult = { ...base, ...(r.known ?? { status: "unchecked", findings: [] }) };
        if (!deep || forward || known.status !== "none") return forward ?? known;
        forward = known; continue;
      }
      if (forward && r.status !== 200) continue;
      if ([401, 403, 405, 406, 407, 429].includes(r.status)) return { ...base, status: "unclear", findings: [REFUSES], refused: true };
      const robots = robotCheck(r.html, r.url); // these often come with an error code
      if (robots) return { ...base, ...robots };
      if (r.status >= 400) { httpStatus = r.status; errors.push(`HTTP ${r.status}`); continue; }
      const verdict = analyse(r.html, r.url, undefined, business);
      if (forward) {
        if (!["ok", "outdated"].includes(verdict.status) || (business && !verdict.mentions)) continue;
        verdict.findings.push("The listed page forwards elsewhere, but the front page is a working site");
      }
      const from = domainOf(host), to = domainOf(new URL(r.url).hostname);
      const label = (d: string) => d.split(".")[0].replaceAll("-", "");
      const ownBrand = label(from) === label(to) || (!!business && distinctive(business.name).some((w) => label(to).includes(w))); // moved to its new domain
      if (business && from !== to && !ownBrand && !verdict.mentions && ["ok", "outdated"].includes(verdict.status))
        return { ...base, status: "unclear", findings: [`The address forwards to ${to}, which does not mention the business`], mentions: false };
      if (new URL(url).hostname !== host && errors.length && verdict.status !== "down")
        verdict.findings.push(`Opens only ${other.startsWith("www.") ? "with" : "without"} www in front, so the listed address fails`);
      return { ...base, ...verdict };
    } catch (e) {
      if (e instanceof RefusedAddress) return { status: "unlisted", findings: ["The listed website address does not lead to a public site"], httpStatus: null, finalUrl: null };
      if (forward) continue;
      errors.push(errorCode(e));
      if (/timeout|abort/i.test(errors.at(-1)!)) slow++;
    }
  }
  if (forward) return forward;
  const dns = errors.some((e) => /ENOTFOUND/.test(e)) && !errors.some((e) => /HTTP \d|CERT|ALTNAME|ECONN/i.test(e))
    ? await publicLookup(host).then(async (a) => (a === "gone" && other !== host ? publicLookup(other) : a)) : null;
  const verdict = classifyFailure(errors, dns);
  // It looks like our own network's trouble. If this machine is online, look once more, and then it is the site's.
  if (verdict.offline && !/Proxy response|HTTP Tunneling/i.test(errors.join("\n")) && (await publicLookup("dns.google")) === "exists") {
    if (!again) return checkSite(address, business, true);
    const name = errors.every((e) => /EAI_AGAIN|ENOTFOUND/.test(e)) ? await publicLookup(host) : null;
    if (name === "gone" || name === "unclear") return { ...classifyFailure(["ENOTFOUND"], name), httpStatus, finalUrl: null };
    return { status: "unchecked", findings: ["The site cannot be reached, although this machine is online"], settle: { status: "unclear", checks: 3 }, httpStatus, finalUrl: null };
  }
  return { ...verdict, httpStatus, finalUrl: null };
}

/** Addresses the business would most likely use, best guess first. "Troks Detailing Auto" may be at troksdetailingauto.lv,
 *  troksdetailing.lv or troks.lv. Most of them do not exist, so they cost no more than a name lookup. */
export function likelyHosts(name: string, email: string | null = null): string[] {
  const own = /\b([a-z0-9-]{3,}\.(?:lv|com|eu))\b/.exec(fold(name))?.[1];
  const words = (fold(name.split(/[|/(]| - /)[0]).match(/[a-z0-9]+/g) ?? []).filter((w) => w !== "sia" && w !== "un" && w !== "and");
  const rare = words.filter((w) => !COMMON.has(w)), fits = (s: string) => s.length >= 4 && s.length <= 40;
  const full = words.join(""), two = words.slice(0, 2).some((w) => !COMMON.has(w)) ? words.slice(0, 2).join("") : "", one = COMMON.has(words[0]) ? "" : words[0] ?? "";
  const [box = "", at = ""] = (email ?? "").toLowerCase().split("@"); // troksdetailing@gmail.com
  const mailbox = /^(gmail|inbox)\./.test(at) && /^[a-z-]{6,}$/.test(box) && rare.some((w) => w.length > 3 && box.includes(w)) ? box : "";
  const lv = [full, words.join("-"), rare.join(""), rare.join("-"), two, mailbox, one].filter(fits).map((n) => `${n}.lv`);
  const abroad = [full, two].filter(fits).flatMap((n) => [`${n}.com`, `${n}.eu`]);
  return [...new Set([...(own ? [own] : []), ...lv.slice(0, 1), ...abroad.slice(0, 2), ...lv.slice(1), ...abroad.slice(2)])].slice(0, 10);
}

/** Up to "most" pages of the same site that may hold contacts or a list of addresses. */
function placeLinks(html: string, url: string, most: number) {
  const out = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*?href=["']([^"'#]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
    if (out.size >= most) break;
    if (!PLACES.test(`${m[1].replace(/^https?:\/\/[^/]+/, "")} ${m[2].replace(/<[^>]+>/g, " ")}`) || !URL.canParse(m[1], url)) continue;
    const next = new URL(m[1], url);
    if (next.origin === new URL(url).origin && next.href !== url) out.add(next.href);
  }
  return [...out];
}

/** Looks for a website that the listing does not mention. Only a page showing the same phone or email counts as a match. */
export async function findSite(business: Business): Promise<{ website: string | null; tried: string[]; offline?: boolean }> {
  const proof = { ...business, name: "" };
  const tried = likelyHosts(business.name, business.email);
  if (!business.phone && !business.email) return { website: null, tried: [] }; // nothing to recognise it by
  const resolves = (host: string) => lookup(host).then(() => true, (e) => (e.code === "ENOTFOUND" ? false : null));
  for (const host of tried) {
    let found = await resolves(host);
    // A busy machine can fail to find a name that exists, so ask again, and ask a public server about the best guess.
    if (found === null || (found === false && host === tried[0] && (await publicLookup(host)) === "exists")) found = await resolves(host);
    if (!found) continue;
    for (const start of [`https://${host}/`, `https://www.${host}/`, `http://${host}/`]) {
      try {
        const r = await get(start);
        if (r.known) break;
        if (r.status !== 200) continue;
        if (mentionsBusiness(r.html, proof)) return { website: new URL(r.url).origin, tried };
        for (const page of placeLinks(r.html, r.url, 3)) {
          const c = await get(page).catch(() => null);
          if (c && !c.known && c.status === 200 && mentionsBusiness(c.html, proof)) return { website: new URL(r.url).origin, tried };
        }
        break;
      } catch (e) { if (/timeout|abort/i.test(errorCode(e))) break; }
    }
  }
  return { website: null, tried, offline: tried.length > 0 && !(await online()) };
}

/** The part of a name that sets a business apart, such as "terion" in "Veterinārā klīnika Terion". */
export const distinctive = (name: string) => (fold(name).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 3 && !COMMON.has(w) && !/^\d+$/.test(w));

const opened = new Map<string, Promise<string>>();
const PLACES = /kontakt|contact|sazin|filial|veikal|salon|klinik|adres|branch|location|store|shop|контакт|филиал|адрес|магазин/i;
/** The site's listed page, front page and up to four pages that may list its addresses. Read once per run, however many branches ask. */
export function sitePages(website: string): Promise<string> {
  const start = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`);
  const load = async () => {
    let all = "";
    const queue = [...new Set([start.href, new URL("/", start).href])], seen = new Set(queue);
    for (let i = 0; i < queue.length && i < 6; i++) {
      try {
        const r = await get(queue[i]);
        if (r.known || r.status !== 200 || robotCheck(r.html, r.url)) { if (i === 0 && r.status !== 404) break; continue; }
        all += ` ${r.html.replace(/<(style|svg)\b[\s\S]*?<\/\1>/gi, "").slice(0, 1_000_000)}`; // the footer often holds the phone
        if (i > 1) continue;
        for (const next of placeLinks(r.html, r.url, 4)) if (!seen.has(next) && queue.length < 6) { seen.add(next); queue.push(next); }
      } catch { if (i === 0) break; }
    }
    return all;
  };
  const key = start.href;
  if (!opened.has(key)) opened.set(key, load());
  return opened.get(key)!;
}

/** Do the site's pages show this business's phone, email or street address? */
export function showsContact(html: string, business: Business & { address: string | null }) {
  if (mentionsBusiness(html, { ...business, name: "" })) return true;
  const at = /^(.*?)\s+(\d+\p{L}?)\b/u.exec(fold(business.address ?? ""));
  const street = (at?.[1].match(/\p{L}{4,}/gu) ?? []).filter((w) => !/^(iela|gatve|bulvaris|prospekts|street|laukums)$/.test(w)).at(-1);
  return !!at && !!street && new RegExp(`${street}[^<>\\d]{0,20}\\b${at[2]}(?![\\p{L}\\d])`, "u").test(fold(html));
}
