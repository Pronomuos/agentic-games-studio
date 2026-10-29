#!/usr/bin/env python3
"""Validate and reproducibly ZIP the Flumen plugin, without credentials or repo files.

This is a local package/contract check, not an OpenAI review or a behavioral eval.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path
import zipfile

REPO = Path(__file__).resolve().parents[1]
PLUGIN = REPO / "plugins" / "flumen-games"
ALLOWED_TOP = {"plugin.json", "mcp.json", "skills", "assets"}
ALLOWED_SUFFIXES = {".md", ".yaml", ".json", ".svg", ".png", ".webp", ".jpg"}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def local_file(root, value, base=None):
    path = (base or root) / value
    require(not path.is_symlink(), f"Symlink reference: {value}")
    resolved = path.resolve()
    require(resolved.is_relative_to(root.resolve()), f"Path escapes plugin: {value}")
    require(resolved.is_file(), f"Missing referenced file: {value}")
    return resolved


def validate_package(root, known_tools):
    root = Path(root).resolve()
    files = []
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root)
        require(not path.is_symlink(), f"Symlinks are forbidden: {relative}")
        require(relative.parts[0] in ALLOWED_TOP, f"Unexpected package entry: {relative}")
        if path.is_file():
            require(path.suffix in ALLOWED_SUFFIXES, f"Unexpected file type: {relative}")
            require(path.stat().st_size <= 5 * 1024 * 1024, f"Oversized plugin resource: {relative}")
            files.append(path)
    manifest = json.loads((root / "plugin.json").read_text())
    mcp = json.loads((root / "mcp.json").read_text())
    require(manifest.get("$schema") == "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json", "Wrong plugin schema")
    require(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", manifest["name"]), "Invalid package name")
    require(re.fullmatch(r"\d+\.\d+\.\d+", manifest["version"]), "Use a release version")
    require(mcp.get("$schema") == "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json", "Wrong MCP schema")
    require(set(mcp["mcpServers"]) == {"flumen-games"}, "Expected exactly the Flumen server")
    server = mcp["mcpServers"]["flumen-games"]
    require(server["type"] == "streamable-http" and server["url"] == "https://games.flumen.tech/mcp", "Wrong MCP transport/endpoint")
    # Use discovery/portal OAuth: upstream MCP 1.0.0 currently rejects server extensions.
    require(set(server) == {"type", "url"}, "Use endpoint-only MCP config; OAuth belongs to discovery/portal setup")
    extension = manifest["extensions"]["com.openai"]
    require(not ({"apps", "hooks"} & set(extension)), "App references/hooks are not supported by public submission")
    ui = extension["interface"]
    for field, limit in {"displayName": 30, "shortDescription": 30, "longDescription": 4000, "developerName": 80}.items():
        require(isinstance(ui.get(field), str) and 0 < len(ui[field]) <= limit, f"Invalid {field}")
    for field in ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"]:
        require(ui.get(field, "").startswith("https://games.flumen.tech/"), f"Invalid {field}")
    for field in ["composerIcon", "logo"]:
        require(ui[field].startswith("./"), f"Use root-relative {field}")
        local_file(root, ui[field])
    local_file(root, extension["onboardingSkill"])
    for cases, count in [(extension["review"]["test_cases"]["positive"], 5), (extension["review"]["test_cases"]["negative"], 3)]:
        require(len(cases) == count, f"Expected {count} review cases")
        for case in cases:
            require(case.get("description") and case.get("prompt") and case.get("expected_behavior"), "Incomplete review case")
            tools = {name.strip() for name in case.get("tools_triggered", "").split(",") if name.strip()}
            require(tools <= known_tools, f"Unknown review tools: {sorted(tools - known_tools)}")
            if count == 5:
                require(bool(tools), "Positive case requires expected tools")
    forbidden_keys = {"clientSecret", "test_credentials", "reviewer_instructions"}

    def check_keys(value):
        if isinstance(value, dict):
            require(not forbidden_keys.intersection(value), "Private credentials/reviewer instructions in manifest")
            for child in value.values():
                check_keys(child)
        elif isinstance(value, list):
            for child in value:
                check_keys(child)

    check_keys(manifest)
    check_keys(mcp)
    skills = sorted(root.glob("skills/*/SKILL.md"))
    require(len(skills) >= 1, "No skills")
    for skill in skills:
        text = skill.read_text()
        require(text.startswith("---\n"), f"Missing skill frontmatter: {skill}")
        frontmatter = text.split("---", 2)[1]
        require(f"name: {skill.parent.name}\n" in frontmatter, f"Skill name mismatch: {skill}")
        require(re.search(r"^description: .+", frontmatter, re.M), f"Missing skill trigger: {skill}")
        require("https://games.flumen.tech/mcp" in (skill.parent / "agents/openai.yaml").read_text(), "Missing MCP dependency")
    for path in files:
        if path.suffix != ".md":
            continue
        for link in re.findall(r"\]\(([^)]+)\)", path.read_text()):
            if "://" not in link and not link.startswith("#"):
                local_file(root, link.split("#")[0], path.parent)
    return files


def write_archive(root, files, output):
    root = Path(root).resolve()
    output = Path(output).resolve()
    require(not output.is_relative_to(root.resolve()), "Output ZIP must be outside the plugin source")
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            info = zipfile.ZipInfo(path.relative_to(root).as_posix(), date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, path.read_bytes())
    return hashlib.sha256(output.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate only; don't create a ZIP")
    parser.add_argument("--output", type=Path, help="ZIP destination outside the plugin source")
    args = parser.parse_args()
    source = (REPO / "apps/platform-api/src/routes/mcp.ts").read_text()
    known_tools = set(re.findall(r'register\("([a-z_]+)"', source))
    files = validate_package(PLUGIN, known_tools)
    print(f"Package checks passed: {len(files)} files, {len(known_tools)} server tools; behavioral tests not run.")
    if not args.check:
        version = json.loads((PLUGIN / "plugin.json").read_text())["version"]
        output = args.output or REPO / "dist" / "plugins" / f"flumen-games-{version}.zip"
        digest = write_archive(PLUGIN, files, output)
        print(f"ZIP: {output}\nSHA-256: {digest}")


if __name__ == "__main__":
    main()
