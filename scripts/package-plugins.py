"""Build two native plugin ZIPs from the same reviewed, self-contained files."""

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


def main():
    # Read both sets before writing either ZIP. Never include unlisted local files.
    files = {name: read_required(name) for name in [*SHARED, *MANIFESTS.values()]}
    if DIST.is_symlink():
        raise SystemExit(f"Refusing symbolic link: {DIST}")
    DIST.mkdir(exist_ok=True)
    for host, manifest in MANIFESTS.items():
        output = DIST / f"qa-sdlc-{host}.zip"
        if output.is_symlink():
            raise SystemExit(f"Refusing symbolic link: {output}")
        with ZipFile(output, "w") as archive:
            for name in sorted([manifest, *SHARED]):
                # Fixed timestamp, Unix permissions and stored bytes give repeatable archives.
                entry = ZipInfo(name)
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                archive.writestr(entry, files[name])
        print(output.relative_to(ROOT))


if __name__ == "__main__":
    main()
