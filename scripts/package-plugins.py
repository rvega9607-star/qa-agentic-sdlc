"""Build two native plugin ZIPs from the same reviewed, self-contained files."""

import argparse
import json
import re
from pathlib import Path
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
PLUGIN = ROOT / "plugins" / "qa-sdlc"
DIST = ROOT / "dist"
MANIFESTS = {"claude": ".claude-plugin/plugin.json", "openai": ".codex-plugin/plugin.json"}
SHARED = [
    "LICENSE",
    "README.md",
    "assets/icon.png",
    "skills/workflow/SKILL.md",
    "skills/plan/SKILL.md",
    "skills/plan/example.json",
    "skills/plan/scripts/check.mjs",
    "skills/plan/scripts/policy.ts",
    "skills/automate/SKILL.md",
    "skills/review/SKILL.md",
    "skills/triage/SKILL.md",
    "skills/triage/retry.json",
    "skills/triage/scripts/check.mjs",
    "skills/triage/scripts/health.ts",
]


def read_required(name):
    path = ROOT
    for part in (PLUGIN / name).relative_to(ROOT).parts:
        path = path / part
        if path.is_symlink():
            raise SystemExit(f"Refusing symbolic link: {path}")
    if not path.is_file():
        raise SystemExit(f"Missing plugin file: {path}")
    return path.read_bytes()


def mcp_endpoint(url):
    # Restrict generated packages to a credential-free HTTPS resource on port 443.
    label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    match = re.fullmatch(rf"https://((?:{label}\.)+[a-z]{{2,63}})/mcp", url)
    if not match or len(match[1]) > 253 or match[1].endswith((".localhost", ".local")):
        raise argparse.ArgumentTypeError("Use https://<lowercase-dns-name>/mcp with no credentials or parameters")
    return url


def build(directory, endpoint=None):
    if endpoint is not None:
        mcp_endpoint(endpoint)
    # Read both sets before writing either ZIP. Never include unlisted local files.
    files = {name: read_required(name) for name in [*SHARED, *MANIFESTS.values()]}
    if directory.is_symlink():
        raise SystemExit(f"Refusing symbolic link: {directory}")
    directory.mkdir(exist_ok=True)
    entries = list(SHARED)
    suffix = ""
    if endpoint is not None:
        entries.append(".mcp.json")
        suffix = "-mcp"
        config = {"mcpServers": {"qa-sdlc": {"type": "http", "url": endpoint}}}
        files[".mcp.json"] = json.dumps(config, indent=2).encode()
        # Claude loads .mcp.json automatically. Codex declares it in the manifest.
        name = MANIFESTS["openai"]
        spec = json.loads(files[name])
        spec["mcpServers"] = "./.mcp.json"
        files[name] = json.dumps(spec, indent=2, ensure_ascii=False).encode()
    for host, manifest in MANIFESTS.items():
        output = directory / f"qa-sdlc-{host}{suffix}.zip"
        if output.is_symlink():
            raise SystemExit(f"Refusing symbolic link: {output}")
        with ZipFile(output, "w") as archive:
            for name in sorted([manifest, *entries]):
                # Fixed timestamp, Unix permissions and stored bytes give repeatable archives.
                entry = ZipInfo(name)
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, files[name])
        yield output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mcp-url", help="Optional team resource, e.g. https://qa.example.org/mcp")
    try:
        for output in build(DIST, parser.parse_args().mcp_url):
            print(output.relative_to(ROOT))
    except argparse.ArgumentTypeError as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
