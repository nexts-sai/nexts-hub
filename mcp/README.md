# NEXTS MCP catalog

The MCP category contains launch definitions. Application connector source and tooling are maintained in a separate project.

## Distribution types

1. `official_npm`: an npm MCP package published by the official product/vendor. NEXTS stores its package specifier and runs it directly with `npx`.
2. `community_npm`: an npm MCP package published by an independent community maintainer. NEXTS stores its package specifier and identifies it as third-party.
3. `nexts_hub`: an adapter maintained by NEXTS. Its runtime is distributed as a versioned ZIP package. Desktop clients download those packages and never clone this repository.
4. `remote_mcp`: an HTTPS Streamable HTTP MCP endpoint. The client connects to the endpoint and does not install a local npm package.
5. `local_stdio`: an existing MCP command such as a native CLI, `uvx`, or `python`. Store its `command`, `args`, and `env` directly. The user's desktop launches it using standard MCP stdio; no NEXTS wrapper or ZIP package is required. The executable and any dependencies must already be available on that desktop.

Catalog entries require `id`, `display_name`, `description`, `summary`, `publisher`,
`distribution_type`, `auth_types`, `version`, and `transport`. For `local_stdio`,
use `transport: "stdio"`, a nonempty `command`, an argument array, and `url: null`.
Use `configuration_fields` to collect environment values such as API keys or token
file paths without putting credentials in the catalog. The Craft entries are examples.
Like `nexts-canvas`, they are declarative MCP definitions; Canvas uses an npm
launcher while the Craft entries use separately installed native executables.

## Layout

```text
mcp/
+-- templates/basic-mcp/       manifest template
+-- <published-id>/mcp.json    optional curated Hub launch definition
`-- .agents/mcp/marketplace.json
```

Generated `.tgz` files and temporary build output are ignored. Publish them as GitHub Release assets rather than committing binaries.

## Packaged Python MCP servers

`mcp.json` is the manifest for both the catalog entry and its `nexts_hub` ZIP.
Declare the package launch settings in its `runtime` object:

```json
{
  "id": "wechat",
  "version": "0.1.1",
  "platforms": ["windows"],
  "runtime": {
    "engine": "python",
    "entrypoint": "server.py",
    "python_version": "3.12",
    "python_architecture": "x64"
  }
}
```

Keep the other required catalog fields in the same manifest. The package builder
omits publication URL/hash/size from the archived copy to avoid a self-referential
digest. The installer validates the manifest ID, version, engine, entrypoint and
platform. No separate `runtime.json` is generated for this layout. Existing
packages with `runtime.json` remain supported when `mcp.json` has no `runtime`.
Node packages use `engine: "node"` and `entrypoint: "server.mjs"`; older Node
runtime manifests may omit the engine field.

Build Python packages on Windows with the Nexts managed interpreter using
`node scripts/package-mcp-servers.mjs --mcp wechat --python <managed-python.exe>`.
The packager vendors pinned requirements into `runtime/python`.
The desktop verifies and extracts the ZIP,
prepares managed Python, and launches `python -I -S -B -u server.py`. The bootstrap
loads only the package's explicit dependency directory. Installation never runs
pip or clones source. Native Python packages require a Nexts build with
Python MCP package support. WeChat uses this native layout and contains no Node
launcher. Node is used by this repository's build tooling, not to start the
installed Python MCP. Existing Node MCP packages retain their own launch path.

Publish through `scripts/package-mcp-servers.mjs --mcp wechat --publish`; the
existing publisher writes the actual URL, SHA-256 and size into the catalog.
Build archives under `dist/extend/mcp/` are generated artifacts, not Git files.

## Security and ownership

- Credentials and OAuth tokens are never committed to this repository.
- Account-service owns catalog state, OAuth coordination, visibility, recommendations, and the versioned launch definition.
- The desktop owns installed state and encrypted local credentials.
- Official/community packages remain owned by their original publishers; NEXTS must not silently repackage them.
