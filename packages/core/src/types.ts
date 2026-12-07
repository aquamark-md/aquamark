// SPDX-License-Identifier: MIT
/**
 * Types shared by every module of the core library.
 *
 * Offsets are UTF-16 code unit indexes into a JavaScript string, the same
 * units `String.prototype.slice` uses. Paths are POSIX style, relative to the
 * root of a tree, with `/` separators and no leading slash.
 */

/** The version of the format this library implements. */
export const SPEC_VERSION = "0.1";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * Base class for every error the library throws on purpose.
 *
 * `code` is a stable machine-readable string. Messages name files, counts and
 * error classes only; they never contain document text, comment bodies or
 * names (spec 12.6).
 */
export class AquaMarkError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "AquaMarkError";
    this.code = code;
  }
}

/** Thrown by a function whose implementation has not landed yet. */
export class NotImplementedError extends AquaMarkError {
  constructor(what: string) {
    super("not_implemented", `${what} is not implemented yet`);
    this.name = "NotImplementedError";
  }
}

/** A half-open range `[start, end)` of UTF-16 offsets. A point has `start === end`. */
export interface Range {
  start: number;
  end: number;
}

// ---------------------------------------------------------------------------
// Markers (spec 4)
// ---------------------------------------------------------------------------

/** A marker family: `c` for comment anchors, `s` for suggestions. */
export type MarkerFamily = "c" | "s";

/** The kind of an open marker: a comment anchor, a suggested insertion or a suggested deletion. */
export type MarkerKind = "c" | "s+" | "s-";

/** A matched pair of markers and the text between them (spec 4.2). */
export interface MarkerSegment {
  token: string;
  kind: MarkerKind;
  /** Offset of the first character of the open marker. */
  start: number;
  /** Offset just past the last character of the close marker. */
  end: number;
  /** Offset just past the open marker. */
  innerStart: number;
  /** Offset of the first character of the close marker. */
  innerEnd: number;
  /** The text between the markers, which may itself contain markers. */
  inner: string;
}

/** A marker with no partner (spec 4.2). A reader leaves it in the text. */
export interface OrphanMarker {
  token: string;
  start: number;
  end: number;
  /** The marker's exact text, for example `<!--mica:c:V1StGXR8_Z-->`. */
  marker: string;
}

/** The result of scanning a document for markers. */
export interface MarkerScan {
  /** Paired markers, ordered by the position of their open marker. */
  segments: MarkerSegment[];
  /** Unpaired markers, ordered by position. */
  orphans: OrphanMarker[];
  /** Tokens that have at least one pair, in order of first appearance. */
  tokens: string[];
}

/** The shape of a suggestion thread (spec 4.3). */
export type SuggestionKind = "insert" | "delete" | "replace";

/** What a suggestion proposes. For an insertion `deleted` is empty; for a deletion `inserted` is. */
export interface SuggestionShape {
  kind: SuggestionKind;
  deleted: string;
  inserted: string;
}

/** Every shape a thread's markers can take (spec 4.3), as recorded in `anchor` lines. */
export type ThreadShape = "comment" | "point" | SuggestionKind;

// ---------------------------------------------------------------------------
// Placement (spec 5)
// ---------------------------------------------------------------------------

/** Why a Writer refused to place a marker (spec 5, last paragraph). */
export type PlacementRefusal =
  /** The range is outside the document or has `start > end`. */
  | "out_of_bounds"
  /** The range is empty where the operation needs text. */
  | "empty_range"
  /** A suggestion would land inside an existing suggestion (spec 5.6). */
  | "inside_suggestion"
  /** The marker would land inside a fenced code block's content (spec 5.3). */
  | "inside_code_block"
  /** No position satisfies the table rules (spec 5.1). */
  | "table_structure"
  /** The document changed since the edit was planned (spec 8.5). */
  | "stale_document";

/** A document after a marker operation, with the range the markers now enclose. */
export interface PlacedEdit {
  /** The whole new document text. */
  text: string;
  /** The range of the marked text within `text`, markers excluded. */
  range: Range;
  /** The token the new markers carry. */
  token: string;
}

// ---------------------------------------------------------------------------
// Threads and the sidecar (spec 6, 7, 8)
// ---------------------------------------------------------------------------

/**
 * Who a line is attributed to (spec 7.3). Every field is a claim, never proof.
 * Unknown keys are preserved.
 */
export interface Actor {
  /** The person the line is attributed to. Required. */
  name: string;
  /** The agent that wrote the line on that person's behalf, if any. */
  via?: string;
  /** An optional opaque identifier. */
  id?: string;
  [key: string]: unknown;
}

/** The line kinds defined by spec 7.2 and 8.4. `claim` and `release` are experimental. */
export type KnownLineKind =
  | "comment"
  | "edit"
  | "delete"
  | "anchor"
  | "detached"
  | "resolve"
  | "reopen"
  | "accept"
  | "reject"
  | "claim"
  | "release";

/** Keys every line has (spec 7.1). Unknown keys are kept as they were read. */
export interface LineBase {
  id: string;
  thread: string;
  kind: string;
  /** RFC 3339 time in UTC, ending in `Z`. */
  ts: string;
  actor: Actor;
  [key: string]: unknown;
}

export interface CommentLine extends LineBase {
  kind: "comment";
  body: string;
}
export interface EditLine extends LineBase {
  kind: "edit";
  of: string;
  body: string;
}
export interface DeleteLine extends LineBase {
  kind: "delete";
  of: string;
}
export interface AnchorLine extends LineBase {
  kind: "anchor";
  quote: string;
  heading: string;
  shape: ThreadShape;
}
export interface DetachedLine extends LineBase {
  kind: "detached";
  quote: string;
  heading: string;
  heading_level?: number;
  heading_occurrence?: number;
  heading_ancestors?: string[];
}
export interface ResolveLine extends LineBase {
  kind: "resolve";
}
export interface ReopenLine extends LineBase {
  kind: "reopen";
}
export interface AcceptLine extends LineBase {
  kind: "accept";
  shape: SuggestionKind;
}
export interface RejectLine extends LineBase {
  kind: "reject";
  shape: SuggestionKind;
}
/** Experimental (spec 8.4). */
export interface ClaimLine extends LineBase {
  kind: "claim";
  of: string;
  ttl_s: number;
}
/** Experimental (spec 8.4): ends the claim line `of`. */
export interface ReleaseLine extends LineBase {
  kind: "release";
  of: string;
}

/** Any line of a known kind. */
export type KnownLine =
  | CommentLine
  | EditLine
  | DeleteLine
  | AnchorLine
  | DetachedLine
  | ResolveLine
  | ReopenLine
  | AcceptLine
  | RejectLine
  | ClaimLine
  | ReleaseLine;

/** A line as read from `comments.jsonl`: a known kind, or any other object with the base keys. */
export type ThreadLine = KnownLine | LineBase;

/** One physical line of `comments.jsonl` after parsing. */
export type ParsedLine =
  | { ok: true; index: number; line: ThreadLine; raw: string }
  | { ok: false; index: number; error: LineError; raw: string };

/** Why a physical line was skipped. The raw text is never put in a message. */
export type LineError =
  | "invalid_json"
  | "not_object"
  | "missing_key"
  | "bad_key_type"
  | "too_long";

/** A comment after `edit` and `delete` lines have been applied. */
export interface FoldedComment {
  id: string;
  actor: Actor;
  /** Time of the original `comment` line. */
  ts: string;
  body: string;
  /** Time of the last applied `edit`, if any. */
  editedTs: string | null;
}

/** The decision recorded for a suggestion (spec 7.2, `accept` and `reject`). */
export interface ThreadDecision {
  kind: "accept" | "reject";
  shape: SuggestionKind;
  ts: string;
  actor: Actor;
}

/** One thread after folding (spec 7.2). */
export interface FoldedThread {
  token: string;
  comments: FoldedComment[];
  /** `resolved` when the last `resolve` or `reopen` line is `resolve`. */
  status: "open" | "resolved";
  /** The first `accept` or `reject` line, or null while undecided. */
  decision: ThreadDecision | null;
  /** The last `anchor` line. */
  anchor: AnchorLine | null;
  /** The last `detached` line. */
  detached: DetachedLine | null;
  /** Every `claim` line, in file order. Use `activeClaim` to ask which is live. */
  claims: ClaimLine[];
  /** Every `release` line, in file order. */
  releases: ReleaseLine[];
}

/** The result of folding a whole `comments.jsonl`. */
export interface FoldResult {
  /** Threads in order of their first line. */
  threads: FoldedThread[];
  /** Number of physical lines skipped as malformed (spec 7.4). */
  skipped: number;
  /** Number of well-formed lines whose kind this reader does not know. */
  unknown: number;
}

/** A problem with one line against the bounds of spec 7.5 or the key rules of 7.1. */
export interface LineIssue {
  key: string;
  problem: "missing" | "bad_type" | "too_long" | "bad_format";
}

/** `manifest.json` (spec 6.2). Unknown keys are preserved. */
export interface Manifest {
  aquamark: string;
  key: string;
  /** The document's file name in the folder that holds `.mica`. Never a path. */
  document: string;
  [key: string]: unknown;
}

/** A located sidecar. All paths are relative to the tree root. */
export interface SidecarRef {
  key: string;
  /** For example `notes/.mica/k3J9qzPl2Xa1`. */
  dir: string;
  manifestPath: string;
  commentsPath: string;
}

/** The outcome of spec 6.3. */
export type SidecarLookup =
  | {
      status: "found";
      sidecar: SidecarRef;
      /** `manifest` for step 1, `token` for step 2. */
      via: "manifest" | "token";
      /** True when found by token: a Writer SHOULD repair the manifest. */
      repairManifest: boolean;
    }
  | { status: "none" }
  | { status: "ambiguous_sidecar"; candidates: SidecarRef[] };

/**
 * The storage a tool reads and writes. Paths are relative to the tree root.
 * Implementations must refuse any path that climbs above the root.
 */
export interface FileStore {
  /** The file's text, or null if it does not exist. */
  readText(path: string): Promise<string | null>;
  /** The file's size in bytes, or null if it does not exist. */
  size(path: string): Promise<number | null>;
  /** Replace the file's content, creating parent folders as needed. */
  writeText(path: string, text: string): Promise<void>;
  /** Append to the file, creating it and its parent folders as needed. */
  appendText(path: string, text: string): Promise<void>;
  /** Names of the entries directly inside a folder, or null if it does not exist. */
  list(dir: string): Promise<string[] | null>;
  /** True if the path is an existing folder. */
  isDirectory(path: string): Promise<boolean>;
  /** Move a file or folder. Fails if the destination exists. */
  rename(from: string, to: string): Promise<void>;
}

/** The result of appending one line under spec 8.2. */
export type AppendResult =
  | { ok: true; line: ThreadLine; attempts: number }
  | { ok: false; error: "not_confirmed" | "file_too_large" | "invalid_line"; attempts: number };

// ---------------------------------------------------------------------------
// Recipes (spec 9)
// ---------------------------------------------------------------------------

export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

/** The parsed `every` key. */
export type RecipeEvery =
  | { kind: "day" }
  | { kind: "weekday" }
  | { kind: "days"; days: Weekday[] }
  | { kind: "month-day"; day: number };

/** A recipe block located in a document (spec 9.1). */
export interface RecipeBlock {
  /** The block's exact text from the opening fence line through the closing fence line. */
  text: string;
  /** Offset of the start of the opening fence line. */
  start: number;
  /** Offset just past the closing fence line's end, or the end of the document. */
  end: number;
  /** False when the block runs to the end of the document unclosed. */
  closed: boolean;
  /** The lines between the fences, as one string. */
  content: string;
}

/** A recipe whose header passed every rule of spec 9.1. */
export interface Recipe {
  every: RecipeEvery;
  /** Run times as `HH:MM`, sorted, without repeats. */
  times: string[];
  timezone: string | null;
  scope: "doc" | "folder";
  changes: "edit" | "suggest";
  /** `me` or lower-cased email addresses, in first-seen order, without repeats. */
  notify: string[];
  /** The text below the `---` line. */
  instructions: string;
}

/** Why a recipe header was refused. */
export type RecipeErrorReason =
  | "missing_separator"
  | "bad_line"
  | "unknown_key"
  | "duplicate_key"
  | "missing_every"
  | "bad_every"
  | "missing_by"
  | "bad_by"
  | "times_too_close"
  | "too_many_times"
  | "bad_timezone"
  | "bad_scope"
  | "bad_changes"
  | "bad_notify"
  | "instructions_too_long"
  | "empty_instructions";

export type RecipeParse =
  | { ok: true; recipe: Recipe }
  | { ok: false; reason: RecipeErrorReason; /** 1-based line within the block, when known. */ line?: number };

/** How a run ends (spec 9.3). */
export type RunOutcome = "done" | "nothing_to_change" | "skipped" | "failed";

/** What a run may do, derived from an approved recipe (spec 9.3). */
export interface RunPolicy {
  scope: "doc" | "folder";
  changes: "edit" | "suggest";
  /** Most documents the run may create: 0 for `doc`, 3 for `folder`. */
  maxCreated: number;
  /** Who the run may contact. */
  notify: string[];
}

/** Something a run wants to do. Paths are relative to the tree root. */
export type RunAction =
  | { type: "edit"; path: string; asSuggestion: boolean }
  | { type: "create"; path: string }
  | { type: "move" | "rename" | "delete" | "share"; path: string }
  | { type: "change_recipe"; path: string }
  | { type: "notify"; to: string };

export type RunRefusal =
  | "outside_scope"
  | "create_limit"
  | "forbidden_action"
  | "recipe_change"
  | "notify_not_named"
  | "direct_edit_in_suggest_mode";

export type RunDecision = { allowed: true } | { allowed: false; reason: RunRefusal };

// ---------------------------------------------------------------------------
// Links (spec 10)
// ---------------------------------------------------------------------------

export type LinkKind = "path" | "wiki" | "same_doc" | "id" | "external" | "unsupported";

export type UnsupportedLinkReason = "html_anchor" | "reference_link" | "scheme";

/** A link found in a document. */
export interface LinkRef {
  kind: LinkKind;
  /** The link's exact source text. */
  raw: string;
  start: number;
  end: number;
  /**
   * The link's identity for grouping: for a path the destination as written
   * (angle brackets kept); for a wiki link `[[target#heading]]` without the
   * alias; for an id link the destination; otherwise null.
   */
  key: string | null;
  /**
   * What names the document: a path, a wiki name or an id. Null for other
   * kinds. A path here is percent-decoded, so it can be matched against file
   * names. Spec 10.4 reports a path's target as written (not percent-decoded,
   * a leading `./` dropped); `links.writtenPath(key)` gives that form.
   */
  target: string | null;
  /** The fragment as written after `#` (wiki headings as written, not slugged), or null. */
  fragment: string | null;
  /** Set when `kind` is `unsupported`. */
  unsupported?: UnsupportedLinkReason;
}

export interface TreeFolder {
  id: string;
  name: string;
  /** The parent folder's id, or the tree's root id. */
  parent: string;
}

export interface TreeDoc {
  id: string;
  /** File name, including `.md`. */
  name: string;
  /** The containing folder's id, or the tree's root id. */
  folder: string;
  /** The document's text, when known. Needed to check fragments. */
  content?: string;
}

/**
 * A file in a tree that is not a Markdown document (spec 10.2): an `.mdx`
 * file, an image, a file with no extension. It is known by name only.
 */
export interface TreeFile {
  id: string;
  /** File name. */
  name: string;
  /** The containing folder's id, or the tree's root id. */
  folder: string;
}

/** A tree of folders, documents and other files, as ids. */
export interface Tree {
  root: string;
  folders: TreeFolder[];
  docs: TreeDoc[];
  /** Files that are not Markdown documents, which a relative link may name. Absent means none. */
  files?: TreeFile[];
}

/** Resolves host id links (`mica://doc/<id>`). Only a host can supply one. */
export interface HostResolver {
  /** The document with this id, or null if the host knows none. */
  resolveId(id: string): TreeDoc | null;
}

export type LinkStatus =
  | "resolved"
  | "section_unknown"
  | "broken"
  | "ambiguous"
  | "outside"
  | "unsupported"
  | "needs_host"
  | "external"
  | "same_doc";

export interface LinkResolution {
  status: LinkStatus;
  /**
   * The target's id, for `resolved` and `section_unknown`: a document's, or
   * for a relative link, the id of a file that is not a Markdown document.
   */
  docId?: string;
  /**
   * The resolved fragment slug, or null for the top of the document. On a
   * file that is not a Markdown document, the fragment unchecked (spec 10.3).
   */
  fragment?: string | null;
  /** The same-document fragment, for `same_doc`. */
  sameDoc?: string;
  unsupported?: UnsupportedLinkReason;
}

/** A linkable place in a document: a heading or a fenced code block (spec 10.3). */
export interface Section {
  kind: "heading" | "code";
  /** 1-based line number of the heading or the opening fence. */
  line: number;
  /** The fragment that links to it, without `#`. */
  fragment: string;
}

// ---------------------------------------------------------------------------
// Rendering profile (spec 11)
// ---------------------------------------------------------------------------

/** How a reader treats a fenced code block, by its info string. */
export type FenceClass = "code" | "math" | "mermaid" | "vega-lite" | "wirelith" | "mica-recipe";

export type AlertType = "note" | "tip" | "important" | "warning" | "caution";

export interface FootnoteReport {
  /** Labels in order of first reference to a defined footnote. */
  order: string[];
  /** Labels referenced but never defined, as first written, in order. */
  undefined: string[];
  /** Labels defined but never referenced, as written, in order. */
  unused: string[];
}

export interface MathSpan {
  kind: "inline" | "display";
  /** The TeX source, delimiters and block-quote or list prefixes excluded. */
  tex: string;
  /** Offset of the opening delimiter. */
  start: number;
  /** Offset just past the closing delimiter. */
  end: number;
  /** Offset of the first character of the content. */
  contentStart: number;
  /** Offset just past the last character of the content. */
  contentEnd: number;
}

export type ChartViolation =
  | "too_large"
  | "invalid_json"
  | "not_object"
  | "url"
  | "href_channel"
  | "image_mark"
  | "bind"
  | "too_wide"
  | "sequence_too_long"
  | "too_many_rows";

export type ChartCheck =
  | { ok: true }
  | { ok: false; violation: ChartViolation; message: string; line?: number; column?: number };

/** An edit an agent made, for mending table breaks: the document is `before + agent + after`. */
export interface AgentEdit {
  before: string;
  /** The text the agent's edit replaced. */
  replaced: string;
  /** The text the agent wrote. */
  agent: string;
  after: string;
}

/** One fenced code block, classified. */
export interface FenceInfo {
  /** 1-based line of the opening fence. */
  line: number;
  info: string;
  class: FenceClass;
  /** For `vega-lite` fences, the chart check; otherwise absent. */
  chart?: ChartCheck;
}

/** Everything in a document the rendering profile names. It draws nothing. */
export interface RenderReport {
  fences: FenceInfo[];
  alerts: (AlertType | null)[];
  footnotes: FootnoteReport;
  math: MathSpan[];
  /** 1-based lines holding only `\pagebreak`. */
  pageBreaks: number[];
  /** One entry per table: rows of cells, each `true`, `false` or null. */
  tableTasks: (boolean | null)[][][];
}
