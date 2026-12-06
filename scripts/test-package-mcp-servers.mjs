#!/usr/bin/env node

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { publishMcpPackage, writePublishedPackageMetadata } from "./package-mcp-servers.mjs";
import { readMcpRuntime, stagePythonMcp, writePackagedMcpManifest } from "./package-python-mcp.mjs";

test("legacy Node MCPs need no runtime manifest and Python packages preserve their engine", async () => {
  const root = await mkdtemp(join(tmpdir(), "nexts-mcp-engines-"));
  try {
    const definition = { id: "example", version: "0.1.0" };
    await writeFile(join(root, "server.mjs"), "// node");
    assert.equal((await readMcpRuntime(root, definition)).entrypoint, "server.mjs");
    const runtime = { service: "example", version: "0.1.0", engine: "python", entrypoint: "server.py", pythonVersion: "3.12", pythonArchitecture: "x64" };
    await writeFile(join(root, "server.py"), "# python");
    await writeFile(join(root, "runtime.json"), JSON.stringify(runtime));
    assert.deepEqual(await readMcpRuntime(root, definition), runtime);
    await writeFile(join(root, "runtime.json"), JSON.stringify({ ...runtime, entrypoint: "../outside.py" }));
    await assert.rejects(readMcpRuntime(root, definition), /Invalid MCP runtime/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("mcp.json owns the launch metadata and overrides a legacy runtime manifest", async () => {
  const root = await mkdtemp(join(tmpdir(), "nexts-mcp-manifest-"));
  try {
    const definition = {
      id: "example", version: "0.1.0", platforms: ["windows"],
      runtime: { engine: "python", entrypoint: "server.py", python_version: "3.12", python_architecture: "x64" },
      package_url: "https://example.test/archive.zip", package_sha256: "a".repeat(64), package_size_bytes: 20,
    };
    await writeFile(join(root, "server.py"), "# python");
    const runtime = await readMcpRuntime(root, definition);
    assert.equal(runtime.engine, "python");
    assert.equal(runtime.pythonVersion, "3.12");
    assert.deepEqual(runtime.platforms, ["windows"]);
    await writePackagedMcpManifest(root, definition);
    const packaged = JSON.parse(await readFile(join(root, "mcp.json"), "utf8"));
    assert.deepEqual(packaged.runtime, definition.runtime);
    assert.equal(packaged.package_url, undefined);
    assert.equal(packaged.package_sha256, undefined);
    assert.equal(packaged.package_size_bytes, undefined);
    await assert.rejects(readFile(join(root, "runtime.json")), { code: "ENOENT" });
    await writeFile(join(root, "runtime.json"), JSON.stringify({ service: "other", version: "9", entrypoint: "server.mjs" }));
    assert.deepEqual(await readMcpRuntime(root, definition), runtime);
    for (const invalid of [null, [], { engine: "shell", entrypoint: "server.py" }, { engine: "python", entrypoint: "../server.py" }]) {
      await assert.rejects(readMcpRuntime(root, { ...definition, runtime: invalid }), /Invalid MCP runtime/);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Python staging bundles dependencies at build time and excludes Node launchers", async () => {
  const root = await mkdtemp(join(tmpdir(), "nexts-mcp-python-"));
  try {
    const directory = join(root, "source");
    const staging = join(root, "staging");
    await mkdir(directory);
    await mkdir(staging);
    for (const file of ["server.mjs", "server.py", "wechat_controller.py", "wechat_ocr.ps1", "requirements.txt", "LICENSE", "NOTICE.md", "mcp.json"]) {
      await writeFile(join(directory, file), file === "mcp.json" ? JSON.stringify({ id: "wechat", operations: [], package_sha256: "a".repeat(64) }) : file);
    }
    await writeFile(join(directory, "private.env"), "not a runtime file");
    const calls = [];
    const run = (program, args) => {
      calls.push({ program, args });
      return { status: 0, stdout: args.includes("-c") ? JSON.stringify({ version: "3.12", platform: "win32", bits: 64 }) : "", stderr: "" };
    };
    const item = { id: "wechat", directory, runtime: { engine: "python", pythonVersion: "3.12", pythonArchitecture: "x64" } };
    await stagePythonMcp(item, staging, { python: "managed/python.exe", run });
    assert.equal(await readFile(join(staging, "LICENSE"), "utf8"), "LICENSE");
    assert.equal(await readFile(join(staging, "wechat_controller.py"), "utf8"), "wechat_controller.py");
    assert.equal(await readFile(join(staging, "server.py"), "utf8"), "server.py");
    assert.equal(await readFile(join(staging, "wechat_ocr.ps1"), "utf8"), "wechat_ocr.ps1");
    await assert.rejects(readFile(join(staging, "server.mjs")), { code: "ENOENT" });
    assert.equal(JSON.parse(await readFile(join(staging, "mcp.json"), "utf8")).package_sha256, undefined);
    await assert.rejects(readFile(join(staging, "private.env")), { code: "ENOENT" });
    assert.equal(calls.length, 2);
    assert.ok(calls[1].args.includes("--no-compile"));
    assert.equal(calls[1].args[calls[1].args.indexOf("--target") + 1], join(staging, "runtime", "python"));
    await assert.rejects(stagePythonMcp(item, staging, { python: "wrong.exe", run: () => ({ status: 0, stdout: JSON.stringify({ version: "3.14", platform: "win32", bits: 64 }) }) }), /Python 3.12/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("publishes an MCP archive to the connected-app package endpoint", async () => {
  const root = await mkdtemp(join(tmpdir(), "nexts-mcp-publish-test-"));
  try {
    const packagePath = join(root, "boss-zhipin-0.2.0.zip");
    await writeFile(packagePath, Buffer.from("PK\x03\x04boss-zhipin"));
    let request;
    const fetchImpl = async (url, init) => {
      request = { url, init };
      return new Response(JSON.stringify({
        application: {
          applicationId: "cc.nexts.connector.boss-zhipin",
          latestRelease: { version: "0.2.0", sha256: "a".repeat(64) },
        },
      }), { status: 200, headers: { "content-type": "application/json" } });
    };

    const result = await publishMcpPackage(
      { id: "boss-zhipin", version: "0.2.0", packagePath },
      { apiBase: "https://nexts.test/api/v1", accessToken: "secret", fetchImpl },
    );

    assert.equal(request.url, "https://nexts.test/api/v1/admin/connected-apps/catalog/cc.nexts.connector.boss-zhipin/package");
    assert.equal(request.init.method, "POST");
    assert.equal(request.init.headers.authorization, "Bearer secret");
    assert.equal(request.init.body.get("version"), "0.2.0");
    assert.equal(request.init.body.get("package").name, "boss-zhipin-0.2.0.zip");
    assert.equal(result.application.latestRelease.sha256, "a".repeat(64));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("writes published URL, SHA-256, and size back to mcp.json", async () => {
  const root = await mkdtemp(join(tmpdir(), "nexts-mcp-metadata-test-"));
  try {
    const directory = join(root, "boss-zhipin");
    await mkdir(directory);
    await writeFile(join(directory, "mcp.json"), `${JSON.stringify({ id: "boss-zhipin", version: "0.2.0" })}\n`);
    await writePublishedPackageMetadata({ id: "boss-zhipin", directory }, {
      packageUrl: "https://s.nexts.test/extend/mcp/boss-zhipin/0.2.0/boss-zhipin-0.2.0.zip",
      sha256: "A".repeat(64),
      sizeBytes: 18_982,
    });

    const definition = JSON.parse(await readFile(join(directory, "mcp.json"), "utf8"));
    assert.equal(definition.package_url, "https://s.nexts.test/extend/mcp/boss-zhipin/0.2.0/boss-zhipin-0.2.0.zip");
    assert.equal(definition.package_sha256, "a".repeat(64));
    assert.equal(definition.package_size_bytes, 18_982);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("publishes new Hub IDs after an explicit legacy entry-not-found response", async () => {
  const root = await mkdtemp(join(tmpdir(), "nexts-mcp-new-id-"));
  try {
    const packagePath = join(root, "wechat.zip");
    await writeFile(packagePath, "PK fixture");
    const urls = [];
    await publishMcpPackage({ id: "wechat", version: "0.1.0", packagePath }, {
      apiBase: "https://nexts.test/api/v1", accessToken: "test", fetchImpl: async (url) => {
        urls.push(url);
        return urls.length === 1
          ? new Response(JSON.stringify({ error: { code: "CONNECTED_APP_NOT_FOUND" } }), { status: 404 })
          : new Response(JSON.stringify({ application: { applicationId: "ai.nexts.connector.wechat" } }));
      },
    });
    assert.equal(urls.length, 2);
    assert.ok(urls[1].endsWith("/ai.nexts.connector.wechat/package"));
    let attempts = 0;
    await assert.rejects(publishMcpPackage({ id: "wechat", version: "0.1.0", packagePath }, {
      apiBase: "https://nexts.test/api/v1", accessToken: "test", fetchImpl: async () => {
        attempts++;
        return new Response(JSON.stringify({ error: { message: "server failure" } }), { status: 500 });
      },
    }));
    assert.equal(attempts, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
