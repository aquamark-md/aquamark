// SPDX-License-Identifier: MIT
/**
 * The headless browser the end-to-end tests drive, through the
 * playwright-core package. Every page records what the tests check on every
 * run: requests to any origin but the page's own, content security policy
 * violations, and uncaught errors.
 */
import { chromium, type Browser, type Page } from "playwright-core";

export interface Watched {
  page: Page;
  /** URLs of requests to another origin. Blob addresses the page made itself are not requests to another origin. */
  foreign: string[];
  /** Directives the page broke. */
  violations: string[];
  errors: string[];
}

let shared: Browser | null = null;

export async function browser(): Promise<Browser> {
  shared ??= await chromium.launch({ headless: true });
  return shared;
}

export async function closeBrowser(): Promise<void> {
  await shared?.close();
  shared = null;
}

export async function watchedPage(origin: string): Promise<Watched> {
  const context = await (await browser()).newContext({ bypassCSP: false });
  const page = await context.newPage();
  const watched: Watched = { page, foreign: [], violations: [], errors: [] };
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("blob:") || url.startsWith("data:")) {
      if (url.startsWith("data:")) watched.foreign.push("data: address");
      return;
    }
    if (new URL(url).origin !== origin) watched.foreign.push(url);
  });
  page.on("pageerror", (err) => watched.errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") watched.errors.push(msg.text());
  });
  await page.exposeFunction("__deskViolation", (directive: string) => watched.violations.push(directive));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __deskViolation(d: string): void }).__deskViolation(`${e.effectiveDirective} ${e.blockedURI}`);
    });
  });
  return watched;
}
