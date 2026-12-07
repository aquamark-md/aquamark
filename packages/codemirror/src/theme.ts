// SPDX-License-Identifier: MIT
/**
 * A small default theme. Every colour comes from a CSS variable the host may
 * set on the editor or any element around it:
 *
 * | Variable | Used for |
 * |---|---|
 * | `--am-anchor-bg` | the background of a comment's text |
 * | `--am-anchor-selected-bg` | the background of the selected thread's text |
 * | `--am-anchor-resolved-opacity` | how faint a resolved thread's text is drawn |
 * | `--am-insert-color` | suggested insertions |
 * | `--am-delete-color` | suggested deletions |
 * | `--am-point-color` | the point comment widget |
 * | `--am-orphan-color` | orphan markers |
 *
 * Defaults differ for light and dark editors.
 */
import { EditorView } from "@codemirror/view";

const v = (name: string): string => `var(--am-${name}, var(--am-default-${name}))`;

export const baseTheme = EditorView.baseTheme({
  "&light": {
    "--am-default-anchor-bg": "rgba(255, 196, 0, 0.28)",
    "--am-default-anchor-selected-bg": "rgba(255, 170, 0, 0.5)",
    "--am-default-anchor-resolved-opacity": "0.7",
    "--am-default-insert-color": "#116329",
    "--am-default-delete-color": "#a40e26",
    "--am-default-point-color": "#9a6700",
    "--am-default-orphan-color": "#6639ba",
  },
  "&dark": {
    "--am-default-anchor-bg": "rgba(255, 210, 80, 0.22)",
    "--am-default-anchor-selected-bg": "rgba(255, 200, 60, 0.42)",
    "--am-default-anchor-resolved-opacity": "0.7",
    "--am-default-insert-color": "#56d364",
    "--am-default-delete-color": "#ff7b72",
    "--am-default-point-color": "#e3b341",
    "--am-default-orphan-color": "#d2a8ff",
  },
  ".am-anchor": {
    backgroundColor: v("anchor-bg"),
  },
  ".am-anchor-resolved": {
    opacity: v("anchor-resolved-opacity"),
    textDecoration: "underline dotted",
    textDecorationColor: v("point-color"),
  },
  ".am-anchor-selected, .am-anchor.am-anchor-selected": {
    backgroundColor: v("anchor-selected-bg"),
  },
  ".am-insert": {
    color: v("insert-color"),
    textDecoration: "underline",
  },
  ".am-delete": {
    color: v("delete-color"),
    textDecoration: "line-through",
  },
  ".am-resolved": {
    opacity: v("anchor-resolved-opacity"),
  },
  ".am-point": {
    display: "inline-block",
    width: "0.5em",
    height: "0.5em",
    margin: "0 0.1em",
    borderRadius: "50%",
    backgroundColor: v("point-color"),
    verticalAlign: "middle",
  },
  ".am-point.am-anchor-resolved": {
    textDecoration: "none",
  },
  ".am-point.am-anchor-selected": {
    outline: `2px solid ${v("anchor-selected-bg")}`,
  },
  ".am-orphan": {
    color: v("orphan-color"),
    textDecoration: "underline wavy",
  },
});
