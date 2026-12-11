"""Verify both package variants without touching the user's output directory."""

import argparse
import json
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

pack = runpy.run_path(str(Path(__file__).with_name("package-plugins.py")))
build = pack["build"]
endpoint = "https://qa.example.org/mcp"


class PluginPackages(unittest.TestCase):
    def test_endpoint_is_opt_in_and_output_is_reproducible(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            plain = list(build(root))
            remote = list(build(root, endpoint))
            self.assertEqual(len(set(plain + remote)), 4)
            original = [p.read_bytes() for p in plain + remote]
            rebuilt = [*build(root), *build(root, endpoint)]
            self.assertEqual(original, [p.read_bytes() for p in rebuilt])
            for host, manifest in pack["MANIFESTS"].items():
                with ZipFile(root / f"qa-sdlc-{host}.zip") as offline, ZipFile(root / f"qa-sdlc-{host}-mcp.zip") as live:
                    expected = {manifest, *pack["SHARED"]}
                    self.assertEqual(set(offline.namelist()), expected)
                    self.assertNotIn("mcpServers", json.loads(offline.read(manifest)))
                    self.assertEqual(set(live.namelist()), expected | {".mcp.json"})
                    config = json.loads(live.read(".mcp.json"))
                    self.assertEqual(config, {"mcpServers": {"qa-sdlc": {"type": "http", "url": endpoint}}})
                    pointer = "./.mcp.json" if host == "openai" else None
                    self.assertEqual(json.loads(live.read(manifest)).get("mcpServers"), pointer)
                    for name in pack["SHARED"]:
                        self.assertEqual(offline.read(name), live.read(name))

    def test_invalid_endpoints_do_not_create_packages(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for bad in [
                "", "http://qa.example.org/mcp", "https://user:pass@qa.example.org/mcp",
                "https://localhost/mcp", "https://127.0.0.1/mcp", "https://[::1]/mcp",
                "https://qa.example.org:8443/mcp", "https://qa.example.org/x/../mcp",
                "https://qa.example.org\\other/mcp", "https://qa..org/mcp",
                endpoint + "?", endpoint + "?access_token=secret", endpoint + "#fragment", endpoint + "\n",
            ]:
                with self.subTest(bad=bad), self.assertRaises(argparse.ArgumentTypeError):
                    list(build(root, bad))
            self.assertEqual(list(root.iterdir()), [])


if __name__ == "__main__":
    unittest.main()
