// `npm run dev`: starts the Gazellekey API on port 3100 - unless it is already
// running (for example started by start-gazellekey.ps1). Then it says so and
// stops quietly, instead of failing with "EADDRINUSE: address already in use".
import { spawn } from "node:child_process";
import net from "node:net";
import { fileURLToPath } from "node:url";

const NAME = "Gazellekey API";
const PORT = 3100;
const ARGS = ["dev", "-p", String(PORT)];

const inUse = await new Promise((resolve) => {
  const socket = net.connect({ port: PORT, host: "localhost" });
  socket.once("connect", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => resolve(false));
  socket.setTimeout(2000, () => { socket.destroy(); resolve(false); });
});

if (inUse) {
  console.log(`\n  ✓ ${NAME} is already running at http://localhost:${PORT} - nothing to start.`);
  console.log(`    To restart it: close its window ("Gazellekey API" in the taskbar), then run npm run dev again.\n`);
  process.exit(0);
}

const nextBin = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
const child = spawn(process.execPath, [nextBin, ...ARGS], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
