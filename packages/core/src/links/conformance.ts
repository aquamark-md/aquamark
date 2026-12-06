// SPDX-License-Identifier: MIT
/**
 * Conformance handler for the `links` area: `sections` and `resolve`
 * (conformance/README.md).
 */
import { UNSUPPORTED, type CaseInput } from "../conformance/protocol.js";
import type { LinkRef, LinkResolution, Tree } from "../types.js";
import { findLinks, resolveLink, sections, treeHost, writtenPath, type ResolveContext } from "./index.js";

function sectionsAnswer(input: CaseInput): unknown {
  if (typeof input.markdown !== "string") return { error: "invalid_input" };
  return { sections: sections(input.markdown).map((s) => [s.kind, s.line, s.fragment]) };
}

function resultAnswer(resolution: LinkResolution): unknown {
  switch (resolution.status) {
    case "resolved":
      return { file_id: resolution.docId, fragment: resolution.fragment ?? null };
    case "section_unknown":
      return { file_id: resolution.docId, fragment: null, section: "unknown" };
    case "same_doc":
      return { same_doc: resolution.sameDoc ?? "" };
    case "external":
      return { external: true };
    case "unsupported":
      return { unsupported: resolution.unsupported ?? "scheme" };
    default:
      return { status: resolution.status };
  }
}

/**
 * The `key` the cases record. For an id link the seed cases give the
 * destination only when its section is unknown, and null otherwise.
 */
function caseKey(link: LinkRef, resolution: LinkResolution): string | null {
  if (link.kind === "id") return resolution.status === "section_unknown" ? link.key : null;
  return link.key;
}

/** The `target` the cases record: for a path, as written (not percent-decoded). */
function caseTarget(link: LinkRef): string | null {
  if (link.kind === "path" && link.key !== null) return writtenPath(link.key);
  return link.target;
}

function resolveAnswer(input: CaseInput): unknown {
  const tree = input.tree as Tree | undefined;
  const source = input.source as { folder?: unknown } | undefined;
  if (typeof input.markdown !== "string" || !tree || typeof source?.folder !== "string") {
    return { error: "invalid_input" };
  }
  const link = findLinks(input.markdown)[0];
  if (!link) return { error: "no_link" };
  const context: ResolveContext = { tree, sourceFolder: source.folder };
  if (input.host === "tree") context.host = treeHost(tree);
  const resolution = resolveLink(link, context);
  return {
    kind: link.kind,
    key: caseKey(link, resolution),
    target: caseTarget(link),
    result: resultAnswer(resolution),
  };
}

export function handle(input: CaseInput): unknown {
  switch (input.op) {
    case "sections":
      return sectionsAnswer(input);
    case "resolve":
      return resolveAnswer(input);
    default:
      return UNSUPPORTED;
  }
}
