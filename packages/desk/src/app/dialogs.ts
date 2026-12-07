// SPDX-License-Identifier: MIT
/**
 * Modal questions, built on the platform's dialog element so focus is
 * trapped and Escape cancels. Each returns a promise of the answer.
 */
import { h } from "./dom.js";

export interface Choice<T extends string> {
  value: T;
  label: string;
  primary?: boolean;
}

function show(dialog: HTMLDialogElement): void {
  document.body.append(dialog);
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

function close(dialog: HTMLDialogElement): void {
  if (typeof dialog.close === "function" && dialog.open) dialog.close();
  dialog.remove();
}

/** Ask a question with buttons. Resolves with the chosen value, or null on Escape. */
export function ask<T extends string>(title: string, message: string, choices: Choice<T>[]): Promise<T | null> {
  return new Promise((resolve) => {
    const id = `dlg-${Math.random().toString(36).slice(2)}`;
    const dialog = h("dialog", { class: "dialog", "aria-labelledby": `${id}-t`, "aria-describedby": `${id}-m` });
    let answered = false;
    const finish = (v: T | null): void => {
      if (answered) return;
      answered = true;
      close(dialog);
      resolve(v);
    };
    const buttons = choices.map((c) => h("button", { type: "button", class: c.primary ? "primary" : undefined, onclick: () => finish(c.value) }, c.label));
    dialog.append(h("h2", { id: `${id}-t` }, title), h("p", { id: `${id}-m` }, message), h("div", { class: "dialog-actions" }, ...buttons));
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(null);
    });
    show(dialog);
    (buttons.find((_, i) => choices[i]?.primary) ?? buttons[0])?.focus();
  });
}

export interface PromptOptions {
  title: string;
  label: string;
  value?: string;
  hint?: string;
  multiline?: boolean;
  submit: string;
  /** Return an error message to keep the dialog open, or null to accept. */
  validate?: (value: string) => string | null;
  /** Allow an empty answer (a suggestion that deletes). */
  allowEmpty?: boolean;
}

/** Ask for text. Resolves with it, or null when cancelled. */
export function prompt(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const id = `dlg-${Math.random().toString(36).slice(2)}`;
    const field = options.multiline
      ? h("textarea", { id: `${id}-f`, rows: 5, "aria-describedby": `${id}-e ${id}-h` })
      : h("input", { id: `${id}-f`, type: "text", autocomplete: "off", "aria-describedby": `${id}-e ${id}-h` });
    field.value = options.value ?? "";
    const error = h("p", { id: `${id}-e`, class: "dialog-error", role: "alert" });
    const dialog = h("dialog", { class: "dialog", "aria-labelledby": `${id}-t` });
    let answered = false;
    const finish = (v: string | null): void => {
      if (answered) return;
      answered = true;
      close(dialog);
      resolve(v);
    };
    const form = h(
      "form",
      { method: "dialog" },
      h("h2", { id: `${id}-t` }, options.title),
      h("label", { for: `${id}-f` }, options.label),
      field,
      h("p", { id: `${id}-h`, class: "dialog-hint" }, options.hint ?? ""),
      error,
      h("div", { class: "dialog-actions" }, h("button", { type: "button", onclick: () => finish(null) }, "Cancel"), h("button", { type: "submit", class: "primary" }, options.submit)),
    );
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const value = field.value;
      if (!options.allowEmpty && value.trim() === "") {
        error.textContent = "This cannot be empty.";
        field.focus();
        return;
      }
      const problem = options.validate?.(value) ?? null;
      if (problem) {
        error.textContent = problem;
        field.focus();
        return;
      }
      finish(value);
    });
    if (options.multiline) {
      field.addEventListener("keydown", (e) => {
        const k = e as KeyboardEvent;
        if (k.key === "Enter" && (k.ctrlKey || k.metaKey)) {
          e.preventDefault();
          form.requestSubmit();
        }
      });
    }
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(null);
    });
    dialog.append(form);
    show(dialog);
    field.focus();
  });
}
