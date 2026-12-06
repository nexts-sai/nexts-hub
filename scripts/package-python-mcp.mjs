import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export async function readMcpRuntime(directory, definition) {
  let runtime;
  try {
    runtime = JSON.parse(await readFile(join(directory, "runtime.json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    runtime = { service: definition.id, version: definition.version, entrypoint: "server.mjs" };
  }
  const engine = runtime.engine ?? "node";
  const entrypoint = { node: "server.mjs", python: "server.py" }[engine];
  if (!entrypoint || runtime.entrypoint !== entrypoint || runtime.service !== definition.id || runtime.version !== definition.version) {
    throw new Error(`Invalid MCP runtime metadata for ${definition.id}@${definition.version}`);
  }
  await readFile(join(directory, entrypoint));
  return runtime;
}

export function defaultBuildPython(env = process.env) {
  return env.NEXTS_MCP_BUILD_PYTHON || (env.LOCALAPPDATA
    ? join(env.LOCALAPPDATA, "NextsAI", "nextsai-runtimes", "nexts-primary-runtime", "dependencies", "python", "python.exe")
    : null);
}

export async function stagePythonMcp(item, runtimeDirectory, { python, run = spawnSync } = {}) {
  if (!python) throw new Error("Pass --python with the Nexts managed Python executable to build this MCP package.");
  const info = run(python, ["-I", "-c", "import json,sys,struct; print(json.dumps({'version':'.'.join(map(str,sys.version_info[:2])),'platform':sys.platform,'bits':struct.calcsize('P')*8}))"], { encoding: "utf8", windowsHide: true });
  if (info.error || info.status !== 0) throw new Error(`Cannot run the build Python: ${info.error?.message || info.stderr}`);
  const detected = JSON.parse(info.stdout.trim());
  if (detected.version !== item.runtime.pythonVersion || detected.platform !== "win32" || detected.bits !== 64 || item.runtime.pythonArchitecture !== "x64") {
    throw new Error(`Build ${item.id} with the Nexts managed Windows x64 Python ${item.runtime.pythonVersion}; received ${JSON.stringify(detected)}`);
  }
  const files = (await readdir(item.directory)).filter((name) => name.endsWith(".py") || name.endsWith(".mjs") || ["mcp.json", "requirements.txt", "LICENSE", "NOTICE.md"].includes(name));
  for (const file of files) await copyFile(join(item.directory, file), join(runtimeDirectory, file));
  // Publication metadata must not participate in the archive that it hashes.
  // Keep the catalog's tool definitions, but avoid a self-referential digest.
  const catalog = JSON.parse(await readFile(join(item.directory, "mcp.json"), "utf8"));
  for (const key of ["package_url", "package_sha256", "package_size_bytes"]) delete catalog[key];
  await writeFile(join(runtimeDirectory, "mcp.json"), `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
  const dependencies = join(runtimeDirectory, "runtime", "python");
  await mkdir(dependencies, { recursive: true });
  const installed = run(python, ["-I", "-m", "pip", "install", "--disable-pip-version-check", "--no-compile", "--no-warn-script-location", "--target", dependencies, "-r", join(item.directory, "requirements.txt")], { encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  if (installed.error || installed.status !== 0) {
    throw new Error(`Failed to bundle ${item.id} dependencies: ${installed.error?.message || installed.stderr || installed.stdout}`);
  }
}
