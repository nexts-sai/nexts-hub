# Upstream attribution

The Windows controller is adapted from
[1052666/WeChat-MCP-Server](https://github.com/1052666/WeChat-MCP-Server),
commit `f60f0d17da84c00370cf2d551074002f13a21208`.
The upstream copyright, license and notices are preserved in `LICENSE`.

Nexts integration version: 0.1.0. This is a Nexts-maintained adaptation, not an
official Tencent integration or an upstream release.

Changes include a stdlib MCP transport with correct notification/ping handling,
Nexts managed-Python packaging with a Node entrypoint for existing clients,
a read-only status tool, serialized desktop
operations, main-process version detection, focus-loss checks and explicit
unverified-submission results. The upstream mouse/keyboard sending approach is
retained. Python dependency licenses are included with their package metadata.
