import { spawn } from "node:child_process";

const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
const children = [];
let shuttingDown = false;

function stopAll(signal = "SIGTERM") {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  for (const child of children) {
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
      continue;
    }
    try {
      process.kill(-child.pid, signal);
    } catch {
      try {
        child.kill(signal);
      } catch {
        // Process already exited.
      }
    }
  }
}

function startWorkspace(workspace) {
  const child = spawn(npmBin, ["run", "dev", `--workspace=${workspace}`], {
    stdio: "inherit",
    detached: true,
    env: process.env,
  });

  children.push(child);

  child.on("exit", (code, signal) => {
    if (!shuttingDown) {
      stopAll("SIGTERM");
      process.exitCode = code ?? (signal ? 1 : 0);
    }
  });

  child.on("error", (err) => {
    console.error(`[fleet:dev] failed to start ${workspace}:`, err.message);
    stopAll("SIGTERM");
    process.exitCode = 1;
  });

  return child;
}

process.on("SIGINT", () => {
  stopAll("SIGINT");
  process.exitCode = 130;
});

// The terminal window was closed.
process.on("SIGHUP", () => {
  stopAll("SIGTERM");
  process.exitCode = 129;
});

process.on("SIGTERM", () => {
  stopAll("SIGTERM");
  process.exitCode = 143;
});

startWorkspace("server");
startWorkspace("client");
