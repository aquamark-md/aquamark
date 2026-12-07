// SPDX-License-Identifier: MIT
/**
 * The local app, served by `aquamark-desk` on this machine. Files are read
 * and written through the server, which stays inside the folder; the name
 * is kept in the command's configuration directory.
 */
import { httpStorage } from "../storage/http.js";
import type { RecipeStateData } from "../shared/recipe-state.js";
import { ReviewApp } from "./review-app.js";
import { h, replace } from "./dom.js";
import type { Host } from "./host.js";
import "./styles.css";

async function getJson<T>(route: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/${route}`, { credentials: "same-origin", cache: "no-store", ...init });
  if (!res.ok) throw new Error(`request failed (${res.status})`);
  return (await res.json()) as T;
}

export async function localHost(): Promise<Host> {
  const session = await getJson<{ folder: string }>("session");
  return {
    mode: "local",
    storage: httpStorage(),
    folderName: session.folder,
    getName: async () => (await getJson<{ name: string | null }>("name")).name,
    setName: async (name) => {
      await getJson("name", { method: "PUT", body: JSON.stringify({ name }), headers: { "Content-Type": "application/json" } });
    },
    recipes: {
      state: (path) => getJson<RecipeStateData>(`recipe?path=${encodeURIComponent(path)}`),
      approve: (path, name) =>
        getJson<RecipeStateData>("recipe/approve", { method: "POST", body: JSON.stringify({ path, name }), headers: { "Content-Type": "application/json" } }),
    },
  };
}

const root = document.getElementById("app");
if (root) {
  localHost()
    .then((host) => new ReviewApp(host, root).start())
    .catch(() => {
      replace(root, h("main", { class: "start" }, h("h1", {}, "AquaMark review"), h("p", {}, "The local server could not be reached. Start the command again and open the address it prints.")));
    });
}
