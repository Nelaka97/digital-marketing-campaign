import { afterEach, describe, expect, it, vi } from "vitest";
import { lookup } from "node:dns/promises";
import { analyse, checkSite, classifyFailure, findSite, knownDestination, likelyHosts, mentionsBusiness, robotCheck, scriptedRedirect, showsContact } from "../lib/site-check";

vi.mock("node:dns/promises", () => ({ lookup: vi.fn(async () => { throw Object.assign(new Error("no such name"), { code: "ENOTFOUND" }); }) }));

const page = (head: string, body: string) => `<html><head><title>Krogs</title>${head}</head><body>${body}${"Ēdienkarte un rezervācijas. ".repeat(10)}</body></html>`;
const modern = '<meta name="viewport" content="width=device-width"><meta name="description" content="Krogs Rīgā">';

describe("analyse", () => {
  it("passes a modern page", () => expect(analyse(page(modern, "© 2026"), "https://a.lv/", 2026)).toEqual({ status: "ok", findings: [] }));
  it("flags a page that ignores phones", () => expect(analyse(page("", ""), "https://a.lv/", 2026).status).toBe("outdated"));
  it("flags a page without https", () => expect(analyse(page(modern, ""), "http://a.lv/", 2026).status).toBe("outdated"));
  it("does not call one old copyright year outdated", () => {
    const r = analyse(page(modern, "© 2015 Krogs"), "https://a.lv/", 2026);
    expect(r).toEqual({ status: "ok", findings: ["Copyright line still says 2015"] });
  });
  it("reads the end of a copyright range", () => expect(analyse(page(modern, "© 2010 - 2026"), "https://a.lv/", 2026).findings).toEqual([]));
  it("adds up weaker signs", () => expect(analyse(page(modern + '<script src="/jquery-1.8.3.min.js"></script>', "© 2014"), "https://a.lv/", 2026).status).toBe("outdated"));
  it("treats a parked domain as down", () => expect(analyse("<title>a.lv</title><body>This domain is for sale</body>", "https://a.lv/").status).toBe("down"));
});

describe("classifyFailure", () => {
  it("does not blame the site for our network", () => expect(classifyFailure(["Proxy response (403) !== 200 when HTTP Tunneling"]).status).toBe("unchecked"));
  it("wants a second check before it calls a missing domain down", () => expect(classifyFailure(["ENOTFOUND", "ENOTFOUND"], "gone")).toMatchObject({ status: "unchecked", settle: { status: "down", checks: 2 } }));
  it("does not call one timeout down", () => expect(classifyFailure(["TimeoutError"])).toMatchObject({ status: "unchecked", settle: { status: "down", checks: 3 } }));
  it("notices that this machine is offline", () => expect(classifyFailure(["ENOTFOUND"], "offline").offline).toBe(true));
});

describe("mixed failures", () => {
  it("does not call a site down when only one try fails to resolve", () => expect(classifyFailure(["ECONNRESET", "ENOTFOUND"]).status).toBe("unchecked"));
});

describe("checkSite", () => {
  it.each(["http://127.0.0.1:5432", "http://localhost", "http://169.254.169.254/", "http://[::1]/"])("refuses %s", async (u) => {
    expect((await checkSite(u)).findings).toEqual(["The listed website address does not lead to a public site"]);
  });
  it("handles an address that is not one", async () => expect((await checkSite("http://")).status).toBe("unlisted"));
});

describe("redirects", () => {
  it("follows a script on an empty page", () => expect(scriptedRedirect('<script> location = "http://a.lv/lat.php"; </script>')).toBe("http://a.lv/lat.php"));
  it("follows a meta refresh", () => expect(scriptedRedirect('<meta http-equiv="Refresh" content="0; url=/lv/">')).toBe("/lv/"));
  it("ignores scripts on a real page", () => expect(scriptedRedirect(page("", '<script>location = "/x"</script>'))).toBeNull());
  it("knows a social profile is not a website", () => expect(knownDestination("www.facebook.com")?.status).toBe("none"));
  it("knows a domain seller", () => expect(knownDestination("www.fruits.co")?.status).toBe("down"));
  it("does not match look-alike hosts", () => expect(knownDestination("notfacebook.com")).toBeNull());
});

describe("whose page is it", () => {
  const krogs = { name: "Kafejnīca Zelta Karote", phone: "+37167123456", email: "info@zeltakarote.lv" };
  const judge = (title: string, body: string, b = krogs) => analyse(`<title>${title}</title>${modern}<body>${body}</body>`, "https://a.lv/", 2026, b);
  it("spots a gambling site on a lapsed domain", () => expect(judge("Situs slot gacor | casino online", "Judi togel ".repeat(80))).toMatchObject({ status: "down", findings: ["The domain has been taken over by a gambling or spam site"] }));
  it("keeps a real hotel that has a casino", () => expect(judge("Zelta Karote casino, slots and jackpot", "Rīga").status).toBe("ok"));
  it("leaves a foreign site without the business or Latvia to a person", () => expect(analyse(`<title>Best shoes</title><a href="https://a.lv/">Home</a>${"Cheap running shoes with free delivery. ".repeat(30)}`, "https://a.lv/", 2026, krogs).status).toBe("unclear"));
  it("accepts another Latvian page that does not name the business", () => expect(judge("Sākums", "Mēs strādājam Rīgā katru dienu. ".repeat(30))).toMatchObject({ status: "ok", mentions: false }));
  it("spots a server's default page", () => expect(judge("Apache2 Debian Default Page: It works", "").status).toBe("down"));
  it("calls an unfinished page outdated", () => expect(judge("Zelta Karote", "Under construction").status).toBe("outdated"));
  it("finds a phone split by coded spaces", () => expect(mentionsBusiness("+371&nbsp;67&nbsp;123&nbsp;456", { ...krogs, name: "", email: null })).toBe(true));
  it("finds a phone however it is written", () => expect(mentionsBusiness("<a>(+371) 67 12-34 56</a>", { ...krogs, name: "", email: null })).toBe(true));
  it("does not accept a common word as the name", () => expect(mentionsBusiness("Skaistumkopšanas salons Rīgā", { name: "Skaistumkopšanas salons", phone: null, email: null })).toBe(false));
  it("guesses likely addresses, the whole name first", () => {
    expect(likelyHosts("Troks Detailing Auto pulēšana", "troksdetailing@gmail.com")).toEqual(expect.arrayContaining(["troksdetailing.lv", "troks.lv"]));
    expect(likelyHosts("The Snuggest Gastro&Pub")).toContain("thesnuggest.com");
    expect(likelyHosts("Optimus Mēbeles")).toContain("optimus.lv");
    expect(likelyHosts("Auto Placis")).toContain("autoplacis.eu");
    expect(likelyHosts("SkinMedik")).toEqual(["skinmedik.lv", "skinmedik.com", "skinmedik.eu"]);
    expect(likelyHosts("Skaistumkopšanas salons Zīle, SIA")).toEqual(expect.arrayContaining(["skaistumkopsanassalonszile.lv", "zile.lv"]));
    expect(likelyHosts("Skaistumkopšanas salons Zīle, SIA")).not.toContain("skaistumkopsanas.lv");
  });
  it("starts with an address inside the name", () => expect(likelyHosts("Riepas1.lv Riepu Serviss")[0]).toBe("riepas1.lv"));
});

describe("robot checks", () => {
  const ask = (html: string, url = "https://a.lv/") => analyse(html, url, 2026, { name: "Reef-Expert", phone: null, email: null });
  it.each([
    ["Cloudflare", "<title>Just a moment...</title><body>Enable JavaScript and cookies to continue</body>"],
    ["an equation", "<title>Security Check</title><body>Please solve the equation to continue. 3 + 4 = ?</body>"],
    ["Anubis", '<title>Oh noes!</title><script src="/.within.website/x/cmd/anubis/static/js/main.mjs"></script><body>Access Denied</body>'],
  ])("does not judge a site behind %s", (_, html) => expect(ask(html)).toMatchObject({ status: "unclear", refused: true }));
  it("leaves a real page with a protected form alone", () => expect(robotCheck(page(modern, "Kontakti. Are you human? This form is protected by reCAPTCHA. Security check for cars"), "https://a.lv/")).toBeNull());
  it("reads a coming soon page before asking whose it is", () => expect(analyse(`<title>Coming soon</title>${modern}<body>${"We open our doors in spring. ".repeat(25)}</body>`, "https://a.lv/", 2026, { name: "Molly", phone: null, email: null })).toMatchObject({ status: "outdated", mentions: true }));
});

describe("does a site list this place", () => {
  const place = { name: "Terion", phone: null, email: null, address: "A. Čaka 124" };
  it("finds the street and number", () => expect(showsContact("<p>A.Čaka iela 124, Rīga</p>", place)).toBe(true));
  it("wants the same number", () => expect(showsContact("<p>A. Čaka iela 12</p><p>Čaka 1240</p>", place)).toBe(false));
});

describe("looking for an unlisted website", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.mocked(lookup).mockImplementation((async () => { throw Object.assign(new Error("no such name"), { code: "ENOTFOUND" }); }) as never); });
  const web = (pages: Record<string, string>) => vi.stubGlobal("fetch", async (u: URL | string) => (pages[String(u)] ? new Response(pages[String(u)]) : new Response("", { status: 404 })));
  const exists = (...hosts: string[]) => vi.mocked(lookup).mockImplementation((async (h: string) => { if (hosts.includes(h)) return [{ address: "93.184.215.14", family: 4 }]; throw Object.assign(new Error("no"), { code: "ENOTFOUND" }); }) as never);
  const snug = { name: "The Snuggest Gastro&Pub", phone: "+37122483543", email: null };
  it("follows a contact link by its text, and asks for the phone", async () => {
    exists("thesnuggest.com");
    web({ "https://thesnuggest.com/": '<a href="/p3"><b>Contact us</b></a>', "https://thesnuggest.com/p3": "Call 22 483 543" });
    expect((await findSite(snug)).website).toBe("https://thesnuggest.com");
    web({ "https://thesnuggest.com/": "The Snuggest, tel. 22 000 000" });
    expect((await findSite(snug)).website).toBeNull();
  });
  it("tries www when the bare address fails", async () => {
    exists("thesnuggest.com", "www.thesnuggest.com");
    web({ "https://www.thesnuggest.com/": "22483543" });
    expect((await findSite(snug)).website).toBe("https://www.thesnuggest.com");
  });
});

describe("cookies and circles", () => {
  const place = { name: "Bodīte", phone: "+37122000001", email: null };
  const redirect = (to: string, ...cookies: string[]) => new Response(null, { status: 302, headers: [["location", to], ...cookies.map((c): [string, string] => ["set-cookie", c])] });
  const serve = (answer: (url: URL, cookie: string) => Response) => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (u: URL | string, init?: RequestInit) => {
      const cookie = new Headers(init?.headers).get("cookie") ?? "";
      if (String(u).startsWith("https://dns.google/")) return Response.json({ Status: 0, Answer: [{ type: 1 }] });
      asked.push(`${u} ${cookie}`.trim());
      return answer(new URL(u), cookie);
    });
    return asked;
  };
  afterEach(() => { vi.unstubAllGlobals(); });
  it("opens a site that sets a cookie and forwards to itself", async () => {
    serve((u, cookie) => (cookie === "a=1; b=2" ? new Response(page(modern, "Bodīte")) : redirect(u.href, "a=1; Path=/; HttpOnly", "b=2; expires=Fri, 01 Jan 2100 00:00:00 GMT")));
    expect((await checkSite("https://bodite.test/", place)).status).toBe("ok");
  });
  it("sends a cookie only to the site that set it, and forgets it after the visit", async () => {
    const asked = serve((u) => (u.hostname === "bodite.test" ? redirect("https://www.bodite.test/", "own=1", "all=1; Domain=bodite.test", "bad=1; Domain=other.test", "old=1; Max-Age=0")
      : u.hostname === "www.bodite.test" ? redirect("https://bodite.example/") : new Response(page(modern, "Bodīte"))));
    await checkSite("https://bodite.test/", place); await checkSite("https://bodite.test/", place);
    const once = ["https://bodite.test/", "https://www.bodite.test/ all=1", "https://bodite.example/"];
    expect(asked).toEqual([...once, ...once]);
  });
  it("does not call a site that forwards in a circle down", async () => {
    const asked = serve((u) => (u.hostname.startsWith("www.") ? new Response("", { status: 404 }) : redirect(u.href)));
    expect(await checkSite("https://bodite.test/", place)).toMatchObject({ status: "unchecked", findings: ["The site keeps forwarding in a circle"], settle: { status: "unclear", checks: 3 } });
    expect(asked).toHaveLength(4);
  });
  it("finds a phone at the end of a very long page", async () => {
    vi.mocked(lookup).mockResolvedValue([{ address: "93.184.216.34", family: 4 }] as never);
    serve(() => new Response(`<html>${"<p>Preces un cenas</p>\n".repeat(150_000)}<a href="tel:+37122000001">22 000 001</a></html>`));
    expect((await findSite({ ...place, name: "Bodīte" })).website).toBe("https://bodite.lv");
    vi.mocked(lookup).mockRejectedValue(Object.assign(new Error("no such name"), { code: "ENOTFOUND" }));
  });
});

describe("a failure that looks like our own network's", () => {
  const fail = (site: string, dns: (name: string) => object | null) => vi.stubGlobal("fetch", async (u: URL | string) => {
    const url = new URL(u);
    if (url.hostname !== "dns.google") throw new TypeError("fetch failed", { cause: Object.assign(new Error(site), { code: site }) });
    const answer = dns(url.searchParams.get("name")!);
    if (!answer) throw new TypeError("fetch failed");
    return Response.json(answer);
  });
  const found = { Status: 0, Answer: [{ type: 1 }] };
  afterEach(() => { vi.unstubAllGlobals(); });
  it("stays our own while this machine is offline", async () => {
    fail("ENETUNREACH", () => null);
    expect(await checkSite("https://bodite.test/")).toMatchObject({ status: "unchecked", offline: true });
  });
  it("is the site's when this machine is online", async () => {
    fail("ENETUNREACH", () => found);
    const r = await checkSite("https://bodite.test/");
    expect(r).toMatchObject({ status: "unchecked", findings: ["The site cannot be reached, although this machine is online"], settle: { status: "unclear", checks: 3 } });
    expect(r.offline).toBeUndefined();
  });
  it("names a fault in the domain", async () => {
    fail("EAI_AGAIN", (name) => (name === "dns.google" ? found : { Status: name.startsWith("gone") ? 3 : 2 }));
    expect(await checkSite("https://gone.test/")).toMatchObject({ findings: ["The domain does not lead anywhere"], settle: { status: "down", checks: 2 } });
    expect(await checkSite("https://bodite.test/")).toMatchObject({ findings: ["The domain has a fault in its settings, so the site cannot be found"], settle: { status: "down", checks: 3 } });
  });
  it("stays our own when a proxy refuses", async () => {
    fail("Proxy response (403) !== 200 when HTTP Tunneling", () => found);
    expect((await checkSite("https://bodite.test/")).offline).toBe(true);
  });
});

describe("where an address leads", () => {
  const hotel = { name: "Fontana Valhalla", phone: null, email: null };
  /** Answers with a page, or with a redirect when the text is an address. Anything else is a 404. */
  const serve = (pages: Record<string, string>) => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (u: URL | string) => {
      asked.push(String(u));
      const hit = pages[String(u)];
      return !hit ? new Response("Not found", { status: 404 }) : hit.startsWith("http") ? new Response(null, { status: 302, headers: { location: hit } }) : new Response(hit);
    });
    return asked;
  };
  afterEach(() => { vi.unstubAllGlobals(); });
  it("looks at the front page when a listed subpage forwards to a booking site", async () => {
    serve({ "https://fontana.test/en": "https://www.booking.com/x", "https://fontana.test/": page(modern, "Fontana Valhalla") });
    expect(await checkSite("https://fontana.test/en", hotel)).toMatchObject({ status: "ok", finalUrl: "https://fontana.test/" });
  });
  it("keeps the forward when the front page is no better", async () => {
    serve({ "https://fontana.test/en": "https://www.booking.com/x" });
    expect(await checkSite("https://fontana.test/en", hotel)).toMatchObject({ status: "none", findings: ["The address only forwards to booking.com"] });
  });
  it("does not try www in front of a site builder's subdomain", async () => {
    const asked = serve({});
    expect(await checkSite("https://night.mozello.test/", hotel)).toMatchObject({ findings: ["The home page returns error 404"] });
    expect(asked.some((u) => u.includes("www."))).toBe(false);
  });
  it("does not call a forward to somebody else's site fine", async () => {
    serve({ "https://bodite.test/": "https://blusa.test/", "https://blusa.test/": page(modern, "Tirgus Rīgā") });
    expect(await checkSite("https://bodite.test/", { ...hotel, name: "Bodīte" })).toMatchObject({ status: "unclear", findings: ["The address forwards to blusa.test, which does not mention the business"] });
  });
  it("accepts a forward to the brand's own new address", async () => {
    serve({ "https://madara-eco.test/": "https://madaracosmetics.example/", "https://madaracosmetics.example/": page(modern, "Skin care") });
    expect((await checkSite("https://madara-eco.test/", { ...hotel, name: "Madara Ecocosmetics" })).status).toBe("ok");
  });
  it("accepts a forward to the same name elsewhere, or to a site that names the business", async () => {
    serve({ "https://bodite.test/": "https://bodite.example/", "https://bodite.example/": page(modern, "Rīga"), "https://old.test/": "https://new.test/", "https://new.test/": page(modern, "Bodīte") });
    expect((await checkSite("https://bodite.test/", { ...hotel, name: "Bodīte" })).status).toBe("ok");
    expect((await checkSite("https://old.test/", { ...hotel, name: "Bodīte" })).status).toBe("ok");
  });
});
