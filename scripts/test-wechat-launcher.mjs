import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolveManagedPython } from "../mcp/wechat/server.mjs";

async function makeRuntime(directory, overrides = {}) {
  await mkdir(join(directory, "dependencies", "python"), { recursive: true });
  await writeFile(join(directory, "runtime.json"), JSON.stringify({
    runtimeName: "nexts-primary-runtime", targetPlatform: "win32", targetArch: "x64",
    pythonVersion: "3.12.13", ...overrides,
  }));
  const python = join(directory, "dependencies", "python", "python.exe");
  await writeFile(python, "test fixture");
  return python;
}

test("uses the Python shipped beside managed Node, including spaces and Unicode paths", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nexts 运行时 "));
  try {
    const python = await makeRuntime(directory);
    assert.equal(await resolveManagedPython({
      execPath: join(directory, "dependencies", "node", "bin", "node.exe"), env: {}, platform: "win32",
    }), python);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("system Node can locate Nexts Python without using system Python or PATH", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nexts-launcher-"));
  try {
    const options = { execPath: join(directory, "system-node", "node.exe"),
      env: { LOCALAPPDATA: directory, PATH: "untrusted-python" }, platform: "win32" };
    await assert.rejects(resolveManagedPython(options), /managed Python 3.12 x64 was not found/);
    const python = await makeRuntime(join(directory, "NextsAI", "nextsai-runtimes", "nexts-primary-runtime"));
    assert.equal(await resolveManagedPython(options), python);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("rejects incompatible managed Python metadata and unsupported platforms", async () => {
  const directory = await mkdtemp(join(tmpdir(), "nexts-launcher-version-"));
  try {
    const options = { execPath: join(directory, "dependencies", "node", "bin", "node.exe"), env: {}, platform: "win32" };
    for (const overrides of [{ pythonVersion: "3.14.0" }, { targetArch: "arm64" }, { runtimeName: "other" }, { targetPlatform: "linux" }]) {
      await makeRuntime(directory, overrides);
      await assert.rejects(resolveManagedPython(options), /managed Python 3.12 x64 was not found/);
    }
    await assert.rejects(resolveManagedPython({ ...options, platform: "linux" }), /requires Windows x64/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
