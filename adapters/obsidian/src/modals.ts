// SPDX-License-Identifier: MIT
/** A small form in a modal: one or two text fields and a button. */
import { Modal, Setting, type App } from "obsidian";

export interface FormField {
  key: string;
  name: string;
  description?: string;
  value?: string;
  /** The form cannot be sent while a required field is empty or only white space. */
  required?: boolean;
}

export interface FormOptions {
  title: string;
  fields: FormField[];
  submit: string;
  onSubmit: (values: Record<string, string>) => void;
}

export class FormModal extends Modal {
  private readonly options: FormOptions;
  private readonly values: Record<string, string> = {};

  constructor(app: App, options: FormOptions) {
    super(app);
    this.options = options;
    for (const f of options.fields) this.values[f.key] = f.value ?? "";
  }

  override onOpen(): void {
    const { contentEl, titleEl } = this;
    titleEl.setText(this.options.title);
    contentEl.empty();
    contentEl.addClass("am-form");
    for (const f of this.options.fields) {
      const setting = new Setting(contentEl).setName(f.name);
      if (f.description) setting.setDesc(f.description);
      setting.addTextArea((area) => {
        area.setValue(this.values[f.key] ?? "").onChange((v) => {
          this.values[f.key] = v;
        });
        area.inputEl.addClass("am-form-input");
        area.inputEl.rows = 4;
      });
    }
    new Setting(contentEl).addButton((b) =>
      b
        .setButtonText(this.options.submit)
        .setCta()
        .onClick(() => this.send()),
    );
  }

  private send(): void {
    for (const f of this.options.fields) {
      if (f.required && (this.values[f.key] ?? "").trim() === "") return;
    }
    this.close();
    this.options.onSubmit({ ...this.values });
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
