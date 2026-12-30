import { describe, expect, it } from "vitest";
import { parseHtml } from "./parser.js";
import type { Source } from "./sources.js";

const source: Source = {
  id: "acme:pricing",
  competitor: "acme",
  url: "https://acme.example.com/pricing",
  type: "pricing",
};

function parse(html: string) {
  return parseHtml(html, source, new Date(0));
}

describe("parseHtml", () => {
  it("extracts title and whitespace-collapsed text", () => {
    const r = parse("<title>Acme</title><body><h1>Plans</h1>\n\n  Pro   tier</body>");
    expect(r.title).toBe("Acme");
    expect(r.text).toContain("Pro tier");
  });

  it("strips script/style noise from extracted text", () => {
    const r = parse("<body>real<script>evil()</script><style>.x{}</style></body>");
    expect(r.text).toBe("real");
  });

  it("keeps http(s) links, resolving relative URLs against the source", () => {
    const r = parse(
      '<body><a href="/plans">a</a><a href="https://other.example.com/x">b</a></body>',
    );
    expect(r.links).toContain("https://acme.example.com/plans");
    expect(r.links).toContain("https://other.example.com/x");
  });

  it("drops non-http(s) link schemes (allowlist, not a javascript: blocklist)", () => {
    const r = parse(
      [
        '<a href="javascript:alert(1)">x</a>',
        '<a href="JavaScript:alert(1)">x</a>', // mixed case
        '<a href="  javascript:alert(1)">x</a>', // leading whitespace
        '<a href="data:text/html,<script>evil</script>">x</a>',
        '<a href="vbscript:msgbox(1)">x</a>',
        '<a href="https://ok.example.com/keep">ok</a>',
      ].join(""),
    );
    expect(r.links).toEqual(["https://ok.example.com/keep"]);
  });

  it("scopes text and links to the content selector", () => {
    const r = parseHtml(
      '<title>Acme</title><nav><a href="/nav">n</a></nav><main>Plans <a href="/p">p</a></main>',
      { ...source, selectors: { content: "main" } },
      new Date(0),
    );
    expect(r.title).toBe("Acme");
    expect(r.text).toBe("Plans p");
    expect(r.links).toEqual(["https://acme.example.com/p"]);
  });

  it("removes every excluded element, nested matches included", () => {
    const r = parseHtml(
      '<body><header>h<nav>n</nav></header>kept<nav><a href="/nav">n</a></nav></body>',
      { ...source, selectors: { exclude: ["nav", "header"] } },
      new Date(0),
    );
    expect(r.text).toBe("kept");
    expect(r.links).toEqual([]);
  });

  it("falls back to the first h1 when the page has no title", () => {
    expect(parse("<body><h1>First</h1><h1>Second</h1></body>").title).toBe("First");
  });

  it("returns empty text when the content selector matches nothing", () => {
    const r = parseHtml(
      "<body>text</body>",
      { ...source, selectors: { content: "main" } },
      new Date(0),
    );
    expect(r.text).toBe("");
  });

  it("survives an unpaired surrogate in the markup", () => {
    expect(parse("<body>a\udc00\udc00b\ud800</body>").text).toContain("a");
  });

  it("dedupes repeated links", () => {
    const r = parse('<body><a href="/p">1</a><a href="/p">2</a></body>');
    expect(r.links).toEqual(["https://acme.example.com/p"]);
  });
});
