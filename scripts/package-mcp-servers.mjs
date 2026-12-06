#!/usr/bin/env node

import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packageDirectory } from "./package-extension.mjs";
import { apiBaseUrl, authenticatePublisher, parseEnvFile, responseJson } from "./package-plugins.mjs";
import { defaultBuildPython, readMcpRuntime, stagePythonMcp, writePackagedMcpManifest } from "./package-python-mcp.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = join(root, "mcp");
const defaultOutput = join(root, "dist", "extend", "mcp");

async function discover() {
  const items = [];
  for (const entry of await readdir(sourceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith("_") || entry.name === "templates") continue;
    const directory = join(sourceRoot, entry.name);
    let definition;
    try {
      definition = JSON.parse(await readFile(join(directory, "mcp.json"), "utf8"));
    } catch {
      continue;
    }
    if (definition.distribution_type === "nexts_hub") {
      if (![definition.id, definition.version].every((value) => typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value))) {
        throw new Error("Invalid MCP package id or version");
      }
      const runtime = await readMcpRuntime(directory, definition);
      items.push({ id: definition.id, version: definition.version, definition, directory, runtime });
    }
  }
  return items.sort((left, right) => left.id.localeCompare(right.id));
}

export async function publishMcpPackage(item, { apiBase, accessToken, fetchImpl = fetch }) {
  const form = new FormData();
  form.set("version", item.version);
  form.set("package", new Blob([await readFile(item.packagePath)], { type: "application/zip" }), basename(item.packagePath));
  const upload = (applicationId) => fetchImpl(`${apiBase}/admin/connected-apps/catalog/${encodeURIComponent(applicationId)}/package`, {
    method: "POST", headers: { authorization: `Bearer ${accessToken}` }, body: form,
  });
  let response = await upload(`cc.nexts.connector.${item.id}`);
  // Existing catalog entries retain cc.*; newly imported Hub entries use ai.*.
  // Retry only the explicit pre-upload "entry not found" response, never an
  // ambiguous transport/server failure after a package might have been stored.
  if (response.status === 404) {
    const body = await response.clone().json().catch(() => null);
    if (body?.error?.code === "CONNECTED_APP_NOT_FOUND") {
      response = await upload(`ai.nexts.connector.${item.id}`);
    }
  }
  return responseJson(response, `Publish ${item.id}`);
}

export async function writePublishedPackageMetadata(item, release) {
  if (
    typeof release?.packageUrl !== "string" || !release.packageUrl.startsWith("https://") ||
    typeof release.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(release.sha256) ||
    !Number.isSafeInteger(release.sizeBytes) || release.sizeBytes <= 0
  ) {
    throw new Error(`Publish ${item.id} did not return complete package metadata.`);
  }
  const manifestPath = join(item.directory, "mcp.json");
  const definition = JSON.parse(await readFile(manifestPath, "utf8"));
  const updated = {
    ...definition,
    package_url: release.packageUrl,
    package_sha256: release.sha256.toLowerCase(),
    package_size_bytes: release.sizeBytes,
  };
  await writeFile(manifestPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
  item.definition = updated;
  return updated;
}

export async function run(argv = process.argv.slice(2)) {
  const publishPackages = argv.includes("--publish");
  const requested = argv.flatMap((value, index) => value === "--mcp" ? [argv[index + 1]] : []).filter(Boolean);
  const envIndex = argv.indexOf("--env-file");
  const apiIndex = argv.indexOf("--api-base");
  const outputIndex = argv.indexOf("--out");
  const pythonIndex = argv.indexOf("--python");
  const python = pythonIndex >= 0 ? resolve(argv[pythonIndex + 1]) : defaultBuildPython();
  const output = outputIndex >= 0 ? resolve(argv[outputIndex + 1]) : defaultOutput;
  const discovered = await discover();
  const selected = discovered.filter((item) => requested.length === 0 || requested.includes(item.id));
  const missing = requested.filter((id) => !discovered.some((item) => item.id === id));
  if (missing.length) throw new Error(`Unknown self-contained MCP server(s): ${missing.join(", ")}`);
  if (!selected.length) throw new Error("No self-contained NEXTS MCP servers were selected.");

  for (const item of selected) {
    const runtimeDirectory = join(root, ".runtime", "mcp", item.id, item.version);
    await rm(runtimeDirectory, { recursive: true, force: true });
    await mkdir(runtimeDirectory, { recursive: true });
    if (item.runtime.engine === "python") {
      await stagePythonMcp(item, runtimeDirectory, { python });
    } else {
      const runtimeFiles = (await readdir(item.directory)).filter((filename) => filename.endsWith(".mjs") || filename.endsWith(".yaml"));
      for (const filename of runtimeFiles) await copyFile(join(item.directory, filename), join(runtimeDirectory, filename));
    }
    if (item.definition.runtime !== undefined) {
      await writePackagedMcpManifest(runtimeDirectory, item.definition);
    } else {
      // Preserve the manifest contract for existing Node and Python packages.
      await writeFile(join(runtimeDirectory, "runtime.json"), `${JSON.stringify({
        ...item.runtime,
        configurationFields: item.definition.configuration_fields.map((field) => ({
          key: field.key,
          label: field.label,
          target: field.target,
          targetKey: field.target_key,
          required: field.required,
          secret: field.secret,
          placeholder: field.placeholder,
          description: field.description,
        })),
      }, null, 2)}\n`, "utf8");
    }
    const packagePath = join(output, item.id, item.version, `${item.id}-${item.version}.zip`);
    const sizeBytes = await packageDirectory(runtimeDirectory, packagePath);
    item.packagePath = packagePath;
    item.sizeBytes = sizeBytes;
    console.log(`Packaged ${item.id}@${item.version} (${sizeBytes} bytes): ${packagePath}`);
  }
  if (publishPackages) {
    const fileValues = envIndex >= 0 ? parseEnvFile(await readFile(resolve(argv[envIndex + 1]), "utf8")) : {};
    const values = { ...fileValues, ...process.env };
    const apiBase = apiBaseUrl(values, apiIndex >= 0 ? argv[apiIndex + 1] : null);
    const accessToken = await authenticatePublisher({ apiBase, values });
    for (const item of selected) {
      const result = await publishMcpPackage(item, { apiBase, accessToken });
      const release = result.application?.latestRelease;
      await writePublishedPackageMetadata(item, release);
      console.log(`Published ${item.id}@${item.version} (${release?.sha256 ?? "SHA-256 unavailable"})`);
    }
  }
  return selected;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
