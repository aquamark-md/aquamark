// SPDX-License-Identifier: MIT
/** The plugin's settings: the name its lines are written under. */
import { PluginSettingTab, Setting, type App, type SettingDefinitionItem } from "obsidian";
import type AquaMarkPlugin from "./main";

export interface AquaMarkSettings {
  /** The person every line is attributed to (spec 7.3). Nothing is written until it is set. */
  actorName: string;
}

export const DEFAULT_SETTINGS: AquaMarkSettings = { actorName: "" };

/** Settings read from the plugin's data, with unknown or malformed values dropped. */
export function readSettings(data: unknown): AquaMarkSettings {
  const o = typeof data === "object" && data !== null ? (data as Record<string, unknown>) : {};
  return { actorName: typeof o.actorName === "string" ? o.actorName : DEFAULT_SETTINGS.actorName };
}

const NAME = "Your name";
const DESCRIPTION =
  "Comments, replies and decisions are written under this name, exactly as typed. Anyone can type any name, so other people see it as written, not as verified. Nothing is written until it is set.";

/**
 * The settings tab. Versions of the app from 1.13 build it from
 * `getSettingDefinitions`, so it can be searched; older ones call `display`.
 */
export class AquaMarkSettingTab extends PluginSettingTab {
  private readonly plugin: AquaMarkPlugin;

  constructor(app: App, plugin: AquaMarkPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    return [{ name: NAME, desc: DESCRIPTION, control: { type: "text", key: "actorName", placeholder: "Name" } }];
  }

  override getControlValue(key: string): unknown {
    return key === "actorName" ? this.plugin.settings.actorName : undefined;
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    if (key !== "actorName" || typeof value !== "string") return;
    this.plugin.settings.actorName = value;
    await this.plugin.saveSettings();
  }

  override display(): void {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName(NAME)
      .setDesc(DESCRIPTION)
      .addText((text) =>
        text
          .setPlaceholder("Name")
          .setValue(this.plugin.settings.actorName)
          .onChange((value) => void this.setControlValue("actorName", value)),
      );
  }
}
