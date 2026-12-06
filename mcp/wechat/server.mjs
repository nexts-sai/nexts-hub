// Compatibility entrypoint for Nexts clients that install server.mjs packages.
// The MCP implementation and all Python dependencies stay in this package.
import { spawn } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

export async function resolveManagedPython({ execPath = process.execPath, env = process.env, platform = process.platform } = {}) {
  if (platform !== "win32") throw new Error("WeChat MCP requires Windows x64.");
  const candidates = [
    // Bundled Node is normally dependencies/node/bin/node.exe.
    resolve(dirname(execPath), "../../.."),
    resolve(dirname(execPath), "../.."),
    ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, "NextsAI", "nextsai-runtimes", "nexts-primary-runtime")] : []),
  ];
  for (const directory of new Set(candidates)) {
    try {
      const runtime = JSON.parse(await readFile(join(directory, "runtime.json"), "utf8"));
      if (runtime.runtimeName !== "nexts-primary-runtime" || runtime.targetPlatform !== "win32"
          || runtime.targetArch !== "x64" || !/^3\.12(?:\.|$)/.test(runtime.pythonVersion ?? "")) continue;
      const python = join(directory, "dependencies", "python", "python.exe");
      if ((await stat(python)).isFile()) return python;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR" && !(error instanceof SyntaxError)) throw error;
    }
  }
  throw new Error("Nexts managed Python 3.12 x64 was not found. Enable or repair the built-in runtime in Nexts settings.");
}

export async function main() {
  const python = await resolveManagedPython();
  const child = spawn(python, ["-I", "-S", "-B", "-u", join(root, "server.py")], {
    cwd: root, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "inherit"],
  });
  // A closed parent pipe also closes Python's stdin, including when the host
  // terminates this launcher. Python cancels pending sends on EOF.
  process.stdin.pipe(child.stdin);
  child.stdout.pipe(process.stdout);
  child.stdin.on("error", (error) => {
    if (error.code !== "EPIPE") console.error(`WeChat MCP input failed: ${error.message}`);
  });
  process.stdout.on("error", () => child.kill());
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => child.kill());
  child.once("error", (error) => console.error(`WeChat MCP could not start managed Python: ${error.message}`));
  child.once("close", (code) => {
    process.stdin.unpipe(child.stdin);
    process.stdin.destroy();
    process.exitCode = code ?? 1;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
