/**
 * Runs the built app and starts it again when it ends (scripts/windows/autostart.ps1 registers this).
 * What the app prints goes to data/logs/app.log; at 10 MB the file becomes app.log.1.
 */
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { setTimeout } from "node:timers";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const LOG = join(ROOT, "data", "logs", "app.log");
const MAX_BYTES = 10 * 1024 * 1024;
const MIN_WAIT = 5_000, MAX_WAIT = 60_000, STABLE = 5 * 60_000;

mkdirSync(dirname(LOG), { recursive: true });
let size = existsSync(LOG) ? statSync(LOG).size : 0;
const write = (chunk) => {
  try {
    if (size > MAX_BYTES) { renameSync(LOG, `${LOG}.1`); size = 0; }
    appendFileSync(LOG, chunk);
    size += chunk.length;
  } catch { /* A log that cannot be written must not stop the app. */ }
};
const note = (text) => write(`${JSON.stringify({ time: new Date().toISOString(), keepRunning: text })}\n`);

let wait = MIN_WAIT;
const start = () => {
  const since = Date.now();
  const app = spawn(process.execPath, [join(ROOT, "server", "dist", "index.js")], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  note(`started, process ${app.pid}`);
  app.stdout.on("data", write);
  app.stderr.on("data", write);
  app.on("error", (error) => note(`cannot start: ${error.message}`));
  app.on("close", (code) => {
    if (Date.now() - since > STABLE) wait = MIN_WAIT;
    note(`ended with code ${code}; starting again in ${wait / 1000} s`);
    setTimeout(start, wait);
    wait = Math.min(wait * 2, MAX_WAIT);
  });
};
start();
