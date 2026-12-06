// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { approvalHash, findRecipe, findRecipeBlocks, sha256Hex, stripRecipes } from "../../src/recipes/index.js";

const count = (doc: string): number => findRecipeBlocks(doc).length;

describe("findRecipeBlocks", () => {
  it("reports text, offsets, content and whether the block is closed", () => {
    const doc = "Intro.\n```mica-recipe\nevery: day\n---\nTidy.\n```\nAfter.\n";
    const [block] = findRecipeBlocks(doc);
    expect(block).toEqual({
      text: "```mica-recipe\nevery: day\n---\nTidy.\n```",
      start: 7,
      end: doc.indexOf("After."),
      closed: true,
      content: "every: day\n---\nTidy.\n",
    });
  });

  it("runs an unclosed block to the end of the document", () => {
    const doc = "```mica-recipe\nevery: day\n";
    const [block] = findRecipeBlocks(doc);
    expect(block).toMatchObject({ text: "```mica-recipe\nevery: day", start: 0, end: doc.length, closed: false });
    expect(block!.content).toBe("every: day\n");
  });

  it("keeps CRLF inside the text and content", () => {
    const doc = "```mica-recipe\r\nevery: day\r\n```\r\n";
    const [block] = findRecipeBlocks(doc);
    expect(block!.text).toBe("```mica-recipe\r\nevery: day\r\n```");
    expect(block!.content).toBe("every: day\r\n");
    expect(block!.end).toBe(doc.length);
  });

  it("finds every block; findRecipe takes the first", () => {
    const doc = "```mica-recipe\nA\n```\n\n~~~mica-recipe\nB\n~~~\n";
    expect(findRecipeBlocks(doc).map((b) => b.content)).toEqual(["A\n", "B\n"]);
    expect(findRecipe(doc)!.content).toBe("A\n");
    expect(findRecipe("No recipe here.\n")).toBeNull();
  });

  it("reads the info string exactly, after trimming", () => {
    expect(count("```mica-recipe\n```\n")).toBe(1);
    expect(count("```   mica-recipe   \n```\n")).toBe(1);
    expect(count("```mica-recipe extra\n```\n")).toBe(0);
    expect(count("```MICA-RECIPE\n```\n")).toBe(0);
    expect(count("```mica-recipes\n```\n")).toBe(0);
    expect(count("```{mica-recipe}\n```\n")).toBe(0);
  });

  it("follows the fence rules for indentation and fence characters", () => {
    expect(count("   ```mica-recipe\n```\n")).toBe(1);
    expect(count("    ```mica-recipe\n```\n")).toBe(0);
    expect(count("\t```mica-recipe\n```\n")).toBe(0);
    expect(count("``mica-recipe\n``\n")).toBe(0);
    // A backtick fence's info string may not hold a backtick; a tilde fence's may.
    expect(count("~~~mica-recipe\n~~~\n")).toBe(1);
  });

  it("closes a fence only with the same character, at least as long, with nothing after", () => {
    const tildeInside = findRecipe("```mica-recipe\n~~~\nstill\n```\n")!;
    expect(tildeInside.content).toBe("~~~\nstill\n");
    const shorter = findRecipe("````mica-recipe\n```\nstill\n````\n")!;
    expect(shorter.content).toBe("```\nstill\n");
    const withInfo = findRecipe("```mica-recipe\n``` not a close\n```\n")!;
    expect(withInfo.content).toBe("``` not a close\n");
    const indented = findRecipe("```mica-recipe\n    ```\n```\n")!;
    expect(indented.content).toBe("    ```\n");
    const longer = findRecipe("```mica-recipe\nx\n`````  \nafter\n")!;
    expect(longer.closed).toBe(true);
    expect(longer.content).toBe("x\n");
  });

  it("counts only top-level blocks", () => {
    expect(count("````text\n```mica-recipe\n```\n````\n")).toBe(0);
    expect(count("> ```mica-recipe\n> ```\n")).toBe(0);
    expect(count("- item\n\n  ```mica-recipe\n  ```\n")).toBe(0);
    expect(count("1. item\n   ```mica-recipe\n   ```\n")).toBe(0);
    expect(count("    indented code\n    ```mica-recipe\n")).toBe(0);
    expect(count("<div>\n```mica-recipe\n```\n</div>\n")).toBe(0);
    expect(count("<!--\n```mica-recipe\n```\n-->\n")).toBe(0);
  });

  it("sees a fence once the container around it has ended", () => {
    expect(count("- item\n\n```mica-recipe\n```\n")).toBe(1);
    expect(count("- item\n```mica-recipe\n```\n")).toBe(1);
    expect(count("> quote\n\n```mica-recipe\n```\n")).toBe(1);
    expect(count("> quote\n```mica-recipe\n```\n")).toBe(1);
    expect(count("<div>\n\n```mica-recipe\n```\n")).toBe(1);
    expect(count("<!--mica:c1-->Noted<!--/mica:c1-->\n```mica-recipe\n```\n")).toBe(1);
    expect(count("A paragraph\n```mica-recipe\n```\n")).toBe(1);
    expect(count("# Heading\n```mica-recipe\n```\n")).toBe(1);
  });

  it("keeps a list item open across a blank line when it is indented enough", () => {
    expect(count("- item\n\n   ```mica-recipe\n   ```\n")).toBe(0);
    expect(count("-   item\n\n  ```mica-recipe\n  ```\n")).toBe(1);
    // An empty list item followed by a blank line has ended.
    expect(count("-\n\n  ```mica-recipe\n  ```\n")).toBe(1);
  });

  it("treats a lazy continuation line as paragraph text, not a fence opener", () => {
    expect(count("> quote\n    ```mica-recipe\n")).toBe(0);
  });
});

describe("stripRecipes", () => {
  it("replaces each block with one blank line, keeping CRLF", () => {
    expect(stripRecipes("A.\r\n```mica-recipe\r\nevery: day\r\n```\r\nB.\r\n")).toEqual({ text: "A.\r\n\r\nB.\r\n", removed: 1 });
  });

  it("uses the previous line's ending when the block's own line has none", () => {
    expect(stripRecipes("A.\r\n```mica-recipe")).toEqual({ text: "A.\r\n\r\n", removed: 1 });
    expect(stripRecipes("```mica-recipe")).toEqual({ text: "\n", removed: 1 });
  });

  it("leaves a document without blocks untouched", () => {
    const doc = "Just text.\n\n> ```mica-recipe\n> ```\n";
    expect(stripRecipes(doc)).toEqual({ text: doc, removed: 0 });
  });

  it("removes every block, the second one too", () => {
    expect(stripRecipes("```mica-recipe\nA\n```\nMid.\n~~~mica-recipe\nB\n~~~\nEnd.\n")).toEqual({
      text: "\nMid.\n\nEnd.\n",
      removed: 2,
    });
  });
});

describe("approvalHash", () => {
  const block = "```mica-recipe\nevery: day\nby: 08:00\n---\nTidy the list.\n```";

  it("hashes the block text with LF endings", () => {
    const expected = sha256Hex(block);
    expect(approvalHash(findRecipe(`Intro.\n\n${block}\n\nEnd.\n`)!)).toBe(expected);
    expect(approvalHash(findRecipe(`Intro.\r\n\r\n${block.replace(/\n/g, "\r\n")}\r\n`)!)).toBe(expected);
    expect(approvalHash(findRecipe(`Intro.\r${block.replace(/\n/g, "\r")}`)!)).toBe(expected);
    expect(approvalHash(block)).toBe(expected);
    expect(approvalHash(block.replace(/\n/g, "\r\n"))).toBe(expected);
  });

  it("changes with any change to the block", () => {
    const base = approvalHash(block);
    expect(approvalHash(block.replace("08:00", "08:01"))).not.toBe(base);
    expect(approvalHash(block.replace("Tidy", "tidy"))).not.toBe(base);
    expect(approvalHash(block.replace("every: day", "every: day "))).not.toBe(base);
    expect(approvalHash(`${block}\n`)).not.toBe(base);
    expect(approvalHash(` ${block}`)).not.toBe(base);
  });

  it("is lowercase hex of 64 characters", () => {
    expect(approvalHash(block)).toMatch(/^[0-9a-f]{64}$/);
  });
});
