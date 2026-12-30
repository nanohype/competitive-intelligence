import { selectAll } from "css-select";
import type { AnyNode, Element } from "domhandler";
import { getAttributeValue, removeElement, textContent } from "domutils";
import { parse } from "parse5";
import { adapter } from "parse5-htmlparser2-tree-adapter";
import type { Source } from "./sources.js";

export interface ParsedContent {
  sourceId: string;
  competitor: string;
  type: string;
  url: string;
  title: string;
  text: string;
  links: string[];
  fetchedAt: Date;
}

/** Every element under `root` that matches `selector`, in document order. */
function select(selector: string, root: AnyNode | AnyNode[]): Element[] {
  return selectAll<AnyNode, Element>(selector, root);
}

/**
 * Extract structured text content from raw HTML using source-specific selectors.
 * Strips navigation, scripts, styles, and other noise.
 */
export function parseHtml(html: string, source: Source, fetchedAt: Date): ParsedContent {
  const document = parse(html, { treeAdapter: adapter });
  const removeAll = (selector: string) => {
    for (const el of select(selector, document)) removeElement(el);
  };

  // Remove noise elements universally
  removeAll("script, style, noscript, iframe, svg, img, video, audio");

  // Remove source-specific exclusions
  if (source.selectors?.exclude) {
    for (const sel of source.selectors.exclude) {
      removeAll(sel);
    }
  }

  // Select content scope
  const scope = select(source.selectors?.content || "body", document);

  const title =
    textContent(select("title", document)).trim() ||
    textContent(select("h1", document).slice(0, 1)).trim();

  // Extract text, collapsing whitespace
  const text = textContent(scope).replace(/\s+/g, " ").trim();

  // Extract links for potential follow-up crawling
  const links: string[] = [];
  for (const el of select(
    "a[href]",
    scope.flatMap((node) => node.children),
  )) {
    const href = getAttributeValue(el, "href");
    if (!href || href.startsWith("#")) continue;
    try {
      const resolved = new URL(href, source.url);
      // Allowlist safe schemes on the RESOLVED url. Blocklisting `javascript:`
      // alone is incomplete — `data:`, `vbscript:`, mixed-case (`JavaScript:`),
      // and whitespace-padded variants all slip a substring check; resolving
      // first and gating on the normalized protocol closes all of them.
      if (resolved.protocol === "http:" || resolved.protocol === "https:") {
        links.push(resolved.toString());
      }
    } catch {
      // skip malformed URLs
    }
  }

  return {
    sourceId: source.id,
    competitor: source.competitor,
    type: source.type,
    url: source.url,
    title,
    text,
    links: [...new Set(links)],
    fetchedAt,
  };
}
