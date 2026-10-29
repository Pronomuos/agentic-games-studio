"""Package-boundary regressions: no network, credentials, uploads or directory writes."""
import importlib.util
import json
from pathlib import Path
import re
import shutil
import tempfile
import unittest
import zipfile

REPO = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("packager", REPO / "scripts/package-chatgpt-plugin.py")
packager = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packager)
TOOLS = set(re.findall(r'register\("([a-z_]+)"', (REPO / "apps/platform-api/src/routes/mcp.ts").read_text()))


class PluginPackageTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        self.root = self.base / "plugin"
        shutil.copytree(packager.PLUGIN, self.root)

    def validate(self):
        return packager.validate_package(self.root, TOOLS)

    def edit_manifest(self, edit):
        path = self.root / "plugin.json"
        manifest = json.loads(path.read_text())
        edit(manifest)
        path.write_text(json.dumps(manifest))

    def test_zip_is_reproducible_and_has_portable_root(self):
        files = self.validate()
        first, second = self.base / "first.zip", self.base / "second.zip"
        self.assertEqual(packager.write_archive(self.root, files, first), packager.write_archive(self.root, files, second))
        with zipfile.ZipFile(first) as archive:
            self.assertIsNone(archive.testzip())
            self.assertIn("plugin.json", archive.namelist())
            self.assertIn("mcp.json", archive.namelist())
            self.assertEqual(len(archive.namelist()), len(files))
            for path in files:
                self.assertEqual(archive.read(path.relative_to(self.root).as_posix()), path.read_bytes())

    def test_unexpected_private_file_rejected(self):
        (self.root / ".env").write_text("dummy, not a credential")
        with self.assertRaisesRegex(ValueError, "Unexpected package entry"):
            self.validate()

    def test_symlink_to_outside_rejected(self):
        outside = self.base / "outside.md"
        outside.write_text("dummy")
        (self.root / "skills/private.md").symlink_to(outside)
        with self.assertRaisesRegex(ValueError, "Symlinks"):
            self.validate()

    def test_reference_traversal_rejected(self):
        self.edit_manifest(lambda m: m["extensions"]["com.openai"]["interface"].update(logo="./../../outside.svg"))
        with self.assertRaisesRegex(ValueError, "escapes"):
            self.validate()

    def test_missing_onboarding_skill_rejected(self):
        (self.root / "skills/flumen-setup/SKILL.md").unlink()
        with self.assertRaisesRegex(ValueError, "Missing referenced file"):
            self.validate()

    def test_tool_renaming_breaks_review_contract(self):
        with self.assertRaisesRegex(ValueError, "Unknown review tools"):
            packager.validate_package(self.root, TOOLS - {"check_game_preview"})

    def test_private_review_credentials_rejected(self):
        self.edit_manifest(lambda m: m["extensions"]["com.openai"]["review"].update(test_credentials="dummy"))
        with self.assertRaisesRegex(ValueError, "Private credentials"):
            self.validate()

    def test_embedded_mcp_authorization_header_rejected(self):
        path = self.root / "mcp.json"
        mcp = json.loads(path.read_text())
        mcp["mcpServers"]["flumen-games"]["headers"] = {"Authorization": "dummy"}
        path.write_text(json.dumps(mcp))
        with self.assertRaisesRegex(ValueError, "endpoint-only"):
            self.validate()

    def test_zip_cannot_be_written_into_package(self):
        with self.assertRaisesRegex(ValueError, "outside the plugin"):
            packager.write_archive(self.root, self.validate(), self.root / "release.zip")


if __name__ == "__main__":
    unittest.main()
