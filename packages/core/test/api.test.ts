// SPDX-License-Identifier: MIT
/**
 * The public surface of @aquamark/core. Tracks implement these functions;
 * this test fails if one disappears or is renamed without updating its users.
 */
import { describe, expect, it } from "vitest";
import * as core from "../src/index.js";

const surface: Record<string, string[]> = {
  markers: ["isToken", "mintToken", "openMarker", "closeMarker", "scan", "strip", "shape", "accept", "reject", "remove"],
  placement: ["anchorRange", "suggestionRange", "addComment", "addSuggestion", "PlacementError", "unguardedMarkers", "addMissingGuards"],
  threads: [
    "parseLines",
    "fold",
    "validateLine",
    "createLine",
    "serializeLine",
    "isAnchored",
    "mergeCopies",
    "activeClaim",
    "claimHolder",
    "claimEnd",
    "isClaimLive",
    "mayAnswer",
    "parseManifest",
    "sidecarPaths",
    "findSidecar",
    "createSidecar",
    "repairManifest",
    "ensureSidecar",
    "readThreads",
    "appendLine",
    "moveDocument",
    "followDocument",
    "conflictCopies",
    "readMergedThreads",
    "mergeConflictCopies",
    "memoryStore",
    "withDocument",
  ],
  review: [
    "clip",
    "headingAt",
    "findQuote",
    "isUnsupportedDocument",
    "storeWriter",
    "lookupSidecar",
    "mintThreadToken",
    "appendLines",
    "addComment",
    "reply",
    "resolve",
    "reopen",
    "addSuggestion",
    "accept",
    "reject",
  ],
  recipes: [
    "findRecipeBlocks",
    "findRecipe",
    "parseRecipe",
    "parseBy",
    "stripRecipes",
    "approvalHash",
    "sha256Hex",
    "runPolicy",
    "checkRunAction",
    "isTimeZone",
    "zoneSupported",
    "checkRunZone",
  ],
  links: ["findLinks", "resolveLink", "slugify", "sections", "treeFromStore"],
  render: [
    "classifyFence",
    "alerts",
    "footnotes",
    "tableTasks",
    "mathSpans",
    "checkChart",
    "mendTableBreaks",
    "isPageBreak",
    "profile",
  ],
};

describe("public surface", () => {
  it("reports the spec version", () => {
    expect(core.SPEC_VERSION).toBe("0.1");
  });
  for (const [mod, names] of Object.entries(surface)) {
    it(`exports every ${mod} function`, () => {
      const ns = (core as unknown as Record<string, Record<string, unknown>>)[mod];
      expect(ns).toBeDefined();
      for (const name of names) expect(typeof ns?.[name], `${mod}.${name}`).toBe("function");
    });
  }
  it("throws typed errors", () => {
    const err = new core.NotImplementedError("x");
    expect(err).toBeInstanceOf(core.AquaMarkError);
    expect(err.code).toBe("not_implemented");
  });
});
