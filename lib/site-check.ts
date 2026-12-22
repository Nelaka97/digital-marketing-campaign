import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { load } from "cheerio";
import type { SiteStatus } from "./constants";

export type SiteResult = { status: SiteStatus; findings: string[]; httpStatus: number | null; finalUrl: string | null };

const TIMEOUT = 15_000;
const MAX_BYTES = 2_000_000;

/** Scores a home page. Two points or more means it is worth offering a redesign. */
export function analyse(html: string, finalUrl: string, year = new Date().getFullYear()): { status: SiteStatus; findings: string[] } {
  const $ = load(html);
  const findings: string[] = [];
  let score = 0;
  const hit = (points: number, text: string) => { score += points; findings.push(text); };

  const scripts = $("script").map((_, e) => $(e).attr("src") ?? "").get().join("\n");
  $("script,style,noscript").remove();
  const text = $("body").text().replace(/\s+/g, " ").trim();
  const title = $("title").first().text().trim();

  if (/domain (name )?(is )?for sale|buy this domain|domain (is )?parked|domēns ir (brīvs|pārdod)|account (has been )?suspended|index of \//i.test(`${title} ${text.slice(0, 1500)}`))
    return { status: "down", findings: ["The address shows a parked, suspended or empty page"] };

  if (finalUrl.startsWith("http:")) hit(2, "No secure connection, so browsers mark it as Not secure");
  if (!$('meta[name="viewport" i]').length) hit(2, "Not set up for phone screens");
  if ($('embed[src*=".swf"],object[data*=".swf"],param[value*=".swf"]').length) hit(2, "Uses Flash, which no browser runs any more");
  if ($("font,center,marquee,frameset").length) hit(1, "Built with HTML tags that were retired years ago");

  const years = [...text.matchAll(/(?:©|\(c\)|copyright)[^0-9]{0,40}((?:19|20)\d\d)(?:\s*[-–—]\s*((?:19|20)\d\d))?/gi)].map((m) => Number(m[2] ?? m[1]));
  const last = Math.max(...years);
  if (years.length && last <= year - 3) hit(1, `Copyright line still says ${last}`);

  const generator = $('meta[name="generator" i]').attr("content") ?? "";
  const wp = /WordPress (\d+)/.exec(generator);
  if ((wp && Number(wp[1]) < 6) || /Joomla! (1|2|3)\b|FrontPage|Dreamweaver/i.test(generator)) hit(1, `Runs on old software (${generator.slice(0, 60)})`);
  if (/jquery[-.\/]?(?:min-)?1\.\d/i.test(scripts)) hit(1, "Uses a JavaScript library from before 2016");

  if (text.length < 150 && !scripts) hit(1, "The home page is almost empty");
  // Useful in a pitch, but too common to call a site outdated on its own.
  if (!$('meta[name="description" i]').attr("content")?.trim()) findings.push("No description for Google results");
  return { status: score >= 2 ? "outdated" : "ok", findings };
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

async function get(start: string) {
  const signal = AbortSignal.timeout(TIMEOUT);
  let url = new URL(start);
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(url);
    const res = await fetch(url, { redirect: "manual", signal, headers: { "user-agent": "Mozilla/5.0 (compatible; website-check)", accept: "text/html", "accept-language": "lv,en;q=0.8" } });
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) { await res.body?.cancel(); url = new URL(next, url); continue; }
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (res.body) for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) { chunks.push(c); if ((size += c.length) > MAX_BYTES) break; }
    return { status: res.status, url: url.href, html: Buffer.concat(chunks).toString("utf8") };
  }
  throw new Error("Too many redirects");
}

export function errorCode(e: unknown): string {
  let x = e as { code?: string; name?: string; message?: string; cause?: unknown } | undefined;
  while (x?.cause) x = x.cause as typeof x;
  return `${x?.code ?? ""} ${x?.name ?? ""} ${x?.message ?? ""}`;
}

/** Turns failed attempts into a status. Anything that may be our own network's fault stays "unchecked". */
export function classifyFailure(errors: string[]): { status: SiteStatus; findings: string[] } {
  const all = errors.join("\n");
  if (/proxy|tunnel|ENETUNREACH|EAI_AGAIN/i.test(all)) return { status: "unchecked", findings: ["Could not be checked from this network"] };
  if (/ENOTFOUND/.test(all)) return { status: "down", findings: ["The domain does not lead anywhere"] };
  if (/CERT|certificate|SELF_SIGNED|ALTNAME/i.test(all)) return { status: "down", findings: ["Browsers block it with a security certificate warning"] };
  if (/ECONNREFUSED|ECONNRESET|socket/i.test(all)) return { status: "down", findings: ["The server refuses connections"] };
  if (/timeout|abort/i.test(all)) return { status: "down", findings: ["The server did not answer within 15 seconds, on two tries"] };
  return { status: "unchecked", findings: ["The check failed for an unknown reason"] };
}

export async function checkSite(address: string): Promise<SiteResult> {
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`); }
  catch { return { status: "unchecked", findings: ["The website address is not valid"], httpStatus: null, finalUrl: null }; }
  const errors: string[] = [];
  for (const scheme of ["https:", "http:"]) {
    u.protocol = scheme;
    try {
      const r = await get(u.href);
      const base = { httpStatus: r.status, finalUrl: r.url };
      if ([401, 403, 407, 429].includes(r.status)) return { ...base, status: "unchecked", findings: ["The site blocks automatic checks, so look at it by hand"] };
      if (r.status >= 400) {
        if (scheme === "https:") { errors.push(`HTTP ${r.status}`); continue; }
        return { ...base, status: "down", findings: [`The home page returns error ${r.status}`] };
      }
      return { ...base, ...analyse(r.html, r.url) };
    } catch (e) {
      if (e instanceof RefusedAddress) return { status: "unchecked", findings: [e.message], httpStatus: null, finalUrl: null };
      errors.push(errorCode(e));
    }
  }
  return { ...classifyFailure(errors), httpStatus: null, finalUrl: null };
}
