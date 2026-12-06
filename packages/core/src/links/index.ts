// SPDX-License-Identifier: MIT
/**
 * Links (spec 10): finding links in a document, resolving them inside a tree,
 * and the fragments of headings and code blocks.
 */
import {
  NotImplementedError,
  type FileStore,
  type HostResolver,
  type LinkRef,
  type LinkResolution,
  type Section,
  type Tree,
} from "../types.js";

/** The host id link scheme and prefix. */
export const HOST_LINK_PREFIX = "mica://doc/";

/**
 * Every link in a document, in order: relative links (angle-bracket
 * destinations included), wiki links (`[[Name]]`, `[[Name#Heading]]`,
 * `[[Name|alias]]`), same-document links, external `http` and `https` links,
 * host id links, and the unsupported forms of spec 10.2 (HTML anchors,
 * reference-style links, other schemes). Links inside code are not links.
 */
export function findLinks(markdown: string): LinkRef[] {
  void markdown;
  throw new NotImplementedError("findLinks");
}

/** The context a link is resolved in. */
export interface ResolveContext {
  tree: Tree;
  /** The id of the folder that holds the linking document. */
  sourceFolder: string;
  /** Resolves host id links. Without one, they are `needs_host` (spec 10.1). */
  host?: HostResolver;
}

/**
 * Resolve one link (spec 10.2): resolved, section unknown, broken, ambiguous,
 * outside, unsupported, or `needs_host` for a host id link with no host.
 * External and same-document links are reported as such, not checked.
 *
 * Paths are relative to the linking document's folder, percent-decoded, and
 * `.md` is required. An exact name match beats a case-insensitive one;
 * several matches are ambiguous. Wiki names match document names anywhere in
 * the tree, case-insensitively, with `.md` optional.
 */
export function resolveLink(link: LinkRef, context: ResolveContext): LinkResolution {
  void link;
  void context;
  throw new NotImplementedError("resolveLink");
}

/**
 * A heading's fragment (spec 10.3): the GitHub-style slug of its rendered
 * text. Code spans count verbatim; emphasis markers, link syntax and other
 * punctuation are dropped; spaces become `-`; letters are lower-cased.
 */
export function slugify(headingText: string): string {
  void headingText;
  throw new NotImplementedError("slugify");
}

/**
 * Every linkable place in a document, in order: headings with `-1`, `-2`
 * appended to repeats, and fenced code blocks (spec 10.3).
 */
export function sections(markdown: string): Section[] {
  void markdown;
  throw new NotImplementedError("sections");
}

/**
 * Build a `Tree` from a store: every folder and `.md` document under `root`,
 * with ids equal to their paths. Sidecar folders are skipped. Document content
 * is read only when `withContent` is true.
 */
export function treeFromStore(store: FileStore, root?: string, withContent?: boolean): Promise<Tree> {
  void store;
  void root;
  void withContent;
  throw new NotImplementedError("treeFromStore");
}
