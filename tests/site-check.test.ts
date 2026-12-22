import { describe, expect, it } from "vitest";
import { analyse, checkSite, classifyFailure, knownDestination, scriptedRedirect } from "../lib/site-check";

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
  it("reports a missing domain as down", () => expect(classifyFailure(["ENOTFOUND", "ENOTFOUND"]).status).toBe("down"));
});

describe("mixed failures", () => {
  it("does not call a site down when only one try fails to resolve", () => expect(classifyFailure(["ECONNRESET", "ENOTFOUND"]).status).toBe("unchecked"));
});

describe("checkSite", () => {
  it.each(["http://127.0.0.1:5432", "http://localhost", "http://169.254.169.254/", "http://[::1]/"])("refuses %s", async (u) => {
    expect((await checkSite(u)).findings).toEqual(["Not a public address"]);
  });
  it("handles an address that is not one", async () => expect((await checkSite("http://")).status).toBe("unchecked"));
});

describe("redirects", () => {
  it("follows a script on an empty page", () => expect(scriptedRedirect('<script> location = "http://a.lv/lat.php"; </script>')).toBe("http://a.lv/lat.php"));
  it("follows a meta refresh", () => expect(scriptedRedirect('<meta http-equiv="Refresh" content="0; url=/lv/">')).toBe("/lv/"));
  it("ignores scripts on a real page", () => expect(scriptedRedirect(page("", '<script>location = "/x"</script>'))).toBeNull());
  it("knows a social profile is not a website", () => expect(knownDestination("www.facebook.com")?.status).toBe("none"));
  it("knows a domain seller", () => expect(knownDestination("www.fruits.co")?.status).toBe("down"));
  it("does not match look-alike hosts", () => expect(knownDestination("notfacebook.com")).toBeNull());
});
