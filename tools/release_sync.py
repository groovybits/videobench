#!/usr/bin/env python3
"""Read-only post-release check. Use an approved VideoBench checkout and exact commit."""
import argparse
from hashlib import sha256
from html.parser import HTMLParser
import io
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tarfile
import tomllib
from urllib.request import Request, build_opener, HTTPRedirectHandler


# Isolated Python (-I) omits the script directory. Load the trusted sibling
# relative to this file only, then restore the original import path.
sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from suite import check_browser
    from suite_assets import check_assets, check_pins
    from suite_members import component_tags, repositories
    from verify import FILE_WRITER, NATIVE_WRITER, player_version, stamp_player
finally:
    sys.path.pop(0)


API = "https://api.github.com/repos/groovybits/"
WEB = "https://ensomnia.net/"
INDEX = "https://index.crates.io/"
NAMES = ("framealign", "ffmpeg-phalign")
OID = r"[0-9a-f]{40}"
FILTERS = {"framealign", "phalign", "audioalign", "avalign", "libvmaf", "phash"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(data):
    return sha256(data).hexdigest()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def read_public(url, limit=2_000_000):
    req = Request(url, headers={"User-Agent": "Ensomnia-Labs-release-check (https://ensomnia.net/lab/)",
                                "Accept-Encoding": "identity", "Cache-Control": "no-cache"})
    with build_opener(NoRedirect).open(req, timeout=20) as res:
        require(res.status == 200 and res.url == url, "unexpected HTTP response")
        data = res.read(limit + 1)
        require(len(data) <= limit, "response too large")
        return data


def exclude_file_writer(files):
    """Check optional assets before comparing the standard distribution."""
    # Keep historical releases valid. Check both sets before removing either.
    player = files.get("lab/videobench/bench.js", b"")
    approved = set()
    for route, scripts in (("file-ts", FILE_WRITER), ("native-ts", NATIVE_WRITER)):
        found = {path for path in files if path.startswith(f"lab/videobench/{route}/")}
        if not found and f"./{route}/panel.mjs".encode() not in player:
            continue
        expected = {"lab/" + path: pin for path, pin in scripts.items()}
        require(found == expected.keys(), "unexpected file writer inventory")
        for path, pin in expected.items():
            require(digest(files[path]) == pin, "unexpected file writer content " + path)
        approved.update(found)
    for path in approved:
        del files[path]


def release_input(source, revision, ui_revision):
    for sha in (revision, ui_revision):
        require(re.fullmatch(OID, sha), "expected full commit IDs")

    def git(*args):
        return subprocess.check_output(["git", "-C", source, "--no-replace-objects", *args],
                                       stdin=subprocess.DEVNULL, timeout=20)

    for sha in set((revision, ui_revision)):
        require(git("cat-file", "-t", sha) == b"commit\n", "unexpected object type")
    raw = git("show", revision + ":suite.json")
    ui_raw = git("show", ui_revision + ":suite.json")
    spec = json.loads(raw)
    check_pins(spec)
    files = {}
    for row in git("ls-tree", "-rz", ui_revision, "lab/").split(b"\0")[:-1]:
        meta, path = row.decode().split("\t", 1)
        require(meta.startswith(("100644 blob ", "100755 blob ")) and all(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", part)
                for part in path.split("/")), "unsafe or non-file asset")
        files[path] = git("cat-file", "blob", meta.split()[-1])
    exclude_file_writer(files)
    for name in ("index.html", "tools.html", "bench.js", "engine/framealign.wasm", "engine/source.zip"):
        require(files.get("lab/videobench/" + name), "missing player asset " + name)
    require(spec["release"].encode() in files["lab/videobench/index.html"], "player links another suite")
    entry = "lab/videobench/index.html"
    if ui_raw != raw:
        # Keep the tagged manifest bytes for GitHub release verification.
        # Only the reviewed UI and the installed app use the maintenance pin.
        browser = json.loads(ui_raw)["browser_matcher"]
        require(ui_revision != revision and browser != spec["browser_matcher"]
                and ui_raw == (json.dumps({**spec, "browser_matcher": browser}, indent=2) + "\n").encode(),
                "UI revision changed the suite manifest outside the browser pin")
        spec = {**spec, "browser_matcher": browser}
        check_browser(spec, player_version(files[entry]),
                      lambda name: files["lab/videobench/engine/" + name])
    files[entry] = stamp_player(files[entry], ui_revision)
    return spec, raw, files


def check_tag(repo, tag, expected, get):
    base = API + repo + "/git/"
    ref = json.loads(get(base + "ref/tags/" + tag))
    require(ref["ref"] == "refs/tags/" + tag, "wrong public ref")
    obj = ref["object"]
    if obj["type"] == "tag":
        require(re.fullmatch(OID, obj["sha"]), "invalid tag object")
        signed = json.loads(get(base + "tags/" + obj["sha"]))
        require(signed["sha"] == obj["sha"] and signed["tag"] == tag, "different tag object")
        obj = signed["object"]
    require(obj["type"] == "commit" and obj["sha"] == expected,
            "public commit mismatch, expected " + expected)
    return expected


class DownloadLinks(HTMLParser):
    """Check the two public entry points separately, including cross-page anchors."""

    def __init__(self, data):
        super().__init__()
        self.links = set()
        self.ids = []
        self.main = False
        self.content = set()
        self.feed(data.decode("utf-8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "main":
            self.main = True
        if "id" in values:
            self.ids.append(values["id"])
        if tag == "a" and values.get("href"):
            self.links.add(values["href"])
            if self.main:
                self.content.add(values["href"])

    def handle_endtag(self, tag):
        if tag == "main":
            self.main = False


def check_downloads(spec, get, public_mac=False):
    home = DownloadLinks(get(WEB + "lab/"))
    page = DownloadLinks(get(WEB + "lab/downloads/"))
    require("/lab/downloads/" in home.links and "/lab/videobench/" in home.content,
            "missing homepage link to Downloads or the player")
    for anchor in ("install", "apple-store", "developer-tools"):
        require("/lab/downloads/#" + anchor in home.links and page.ids.count(anchor) == 1,
                "missing or ambiguous Downloads route for " + anchor)

    # The hosted Mac build moves independently of the source suite.
    def images(links):
        return {link for link in links if re.split("[?#]", link.lower(), maxsplit=1)[0].endswith(".dmg")}

    dmgs = images(home.content)
    require(len(dmgs) == 1 and dmgs == images(page.content) == images(home.links | page.links),
            "missing or inconsistent Mac image links")
    image = next(iter(dmgs))
    require(re.fullmatch(r"/lab/downloads/VideoBench-macOS-\d+\.\d+\.\d+-[a-f0-9]{8}\.dmg", image)
            and image + ".sha256" in page.content, "unexpected Mac image path or missing checksum")
    repo = "https://github.com/groovybits/"
    tag = spec["tag"]
    source = repo + "videobench/blob/" + tag + "/"
    release = repo + "videobench/releases/download/" + tag + "/"
    guide = repo + "videobench/blob/main/INSTALL.md"
    required = {"/lab/videobench/", "/lab/videobench/#shelf", repo + "homebrew-ensomnia",
                source + "compose.registry.yaml", guide,
                release + "VideoBench-" + spec["version"] + ".zip"}
    tags = component_tags(spec)
    required.update(repo + name + "/releases/tag/" + tags[key]
                    for key, name in repositories(spec["version"]).items())
    required.update("https://crates.io/crates/" + spec["components"][key]["crate"] for key in ("core", "filter"))
    required.update(guide + "#" + fragment for fragment in (
        "run-the-player-in-a-container", "add-command-line-analysis", "optional-offline-tapedeck-storage"))
    if public_mac:
        required.add(release + "VideoBench-macOS.zip")
    else:
        required.add(source + "desktop/macos/README.md")
    binary = {link for link in home.links | page.links if link.split("?")[0].endswith("VideoBench-macOS.zip")}
    require(binary == ({release + "VideoBench-macOS.zip"} if public_mac else set()),
            "Mac download does not match verified distribution mode")
    missing = required - page.content
    require(not missing, "missing Downloads links " + ", ".join(sorted(missing)))
    return f"{len(required)} current destinations and {image} with checksum link"


def check_release(spec, raw, get, release_files=None, source_digests=None):
    release = json.loads(get(API + "videobench/releases/tags/" + spec["tag"]))
    require(release["draft"] is False and release["prerelease"] is (spec["stage"] != "stable")
            and release["tag_name"] == spec["tag"] and release["html_url"] == spec["release"],
            "wrong GitHub release, stage or publication state")
    assets = {a["name"]: a for a in release["assets"]}
    names = {"suite.json", "compose.registry.yaml", "VideoBench-" + spec["version"] + ".zip", "SHA256SUMS"}
    require(len(assets) == len(release["assets"]) and names <= assets.keys(), "missing or duplicate release assets")
    require(assets["suite.json"]["digest"] == "sha256:" + digest(raw), "release manifest digest differs")
    if source_digests is not None:
        require(names == source_digests.keys(), "unexpected source download set")
        for name, expected in source_digests.items():
            require(assets[name]["digest"] == "sha256:" + expected, "public digest differs for " + name)
    require(("VideoBench-macOS.zip" in assets) == bool(release_files),
            "Mac release asset requires the downloaded archive, checksum and Developer ID verification")
    if release_files:
        checksum = "VideoBench-macOS.zip.sha256" if "VideoBench-macOS.zip.sha256" in assets else "SHA256SUMS"
        for filename in (checksum, "VideoBench-macOS.zip"):
            local = (release_files / filename).read_bytes()
            require(assets[filename]["digest"] == "sha256:" + digest(local),
                    "public digest differs for " + filename)
        sums = (release_files / checksum).read_text().splitlines()
        lines = [line.split()[0] for line in sums if len(line.split()) == 2
                 and line.split()[1] == "VideoBench-macOS.zip"]
        require(lines == [assets["VideoBench-macOS.zip"]["digest"].removeprefix("sha256:")],
                "incorrect or missing desktop checksum")
    return spec["tag"]


def check_crate(component, get):
    name, version = component["crate"], component["version"]
    path = name[:2] + "/" + name[2:4] + "/" + name
    rows = [json.loads(line) for line in get(INDEX + path).splitlines()]
    selected = [r for r in rows if r["name"] == name and r["vers"] == version]
    require(len(selected) == 1, f"expected {version}, last index entry {rows[-1]['vers'] if rows else 'none'}")
    entry = selected[0]
    require(entry["yanked"] is False, version + " yanked")
    package = name + "-" + version
    blob = get("https://static.crates.io/crates/" + name + "/" + package + ".crate", 8_000_000)
    require(digest(blob) == entry["cksum"], "Cargo index checksum mismatch")
    # No archive extraction onto disk or execution of package code.
    wanted = {package + "/" + f for f in (".cargo_vcs_info.json", "Cargo.toml")}
    info = {}
    total = 0
    with tarfile.open(fileobj=io.BytesIO(blob), mode="r|gz") as tar:
        for i, member in enumerate(tar):
            total += member.size
            require(i < 2048 and 0 <= member.size and total <= 32_000_000, "unexpected archive size")
            if member.name in wanted:
                require(member.name not in info and member.isfile() and member.size <= 128_000,
                        "invalid or duplicate package metadata")
                info[member.name] = tar.extractfile(member).read()
    manifest = tomllib.loads(info[package + "/Cargo.toml"].decode())["package"]
    vcs = json.loads(info[package + "/.cargo_vcs_info.json"])
    require(manifest["name"] == name and manifest["version"] == version, "wrong package identity")
    require(vcs["git"]["sha1"] == component["revision"] and not vcs["git"].get("dirty", False)
            and vcs.get("path_in_vcs", "") == "", "crate source differs from the release pin or was dirty")
    return version + " sha256 " + entry["cksum"]


def check_host(files, get):
    failed = []
    for path, data in {**files, "lab/videobench/": files["lab/videobench/index.html"]}.items():
        try:
            if data != get(WEB + path, len(data)):
                failed.append(path)
        except Exception as exc:
            failed.append(path + " (" + type(exc).__name__ + ")")
    require(not failed, "wrong or unavailable paths " + ", ".join(failed))
    return str(len(files)) + " files plus directory URL"


def check_manifest(files, path, stage):
    manifest = json.loads(path.read_bytes())
    # Existing Labs deployments omit seven original art files from the delivery
    # manifest. The player shares just this one. Still verify its staged and live bytes.
    if "assets/mark.svg" not in manifest:
        manifest["assets/mark.svg"] = digest((stage / "assets/mark.svg").read_bytes())
    failures = [p for p, data in files.items() if manifest.get(p.removeprefix("lab/")) != digest(data)]
    require(not failures, "approved site manifest differs at " + ", ".join(failures))
    return str(len(files)) + " files"


def check_app(spec, files, app, build, ui):
    contents = app / "Contents"
    index = files.get("lab/videobench/index.html", b"")
    version = player_version(index).split("+")[0] if b'id="player-version"' in index else spec["version"]
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    require(info["CFBundleIdentifier"] == "net.ensomnia.videobench.desktop" and
            info["CFBundleShortVersionString"] == version.split("-")[0] and
            info["CFBundleVersion"] == build and info["CFBundleExecutable"] == "VideoBench",
            f"expected installed build {build}, found {info.get('CFBundleVersion')} or wrong identity")
    require(os.access(contents / "MacOS/VideoBench", os.X_OK), "app executable missing")
    resources = contents / "Resources"
    manifest = json.loads((resources / "release-manifest.json").read_bytes())
    records = [{"path": p, "sha256": digest(data), "size": len(data)} for p, data in sorted(files.items())]
    revision = digest(json.dumps(records, sort_keys=True, separators=(",", ":")).encode())
    # The first local 6.3 build identified the source commit instead of a
    # content digest. Require the exact commit and every matching file either way.
    legacy = (build == "6.3" and spec["version"] == "0.2.0-beta.6" and
              manifest["upstreamRevision"] == ui and "browserMatcher" not in manifest)
    current = (manifest.get("browserMatcher") == spec["browser_matcher"] and
               manifest["upstreamRevision"] == "sha256:" + revision)
    require(manifest["product"] == "VideoBench Desktop" and manifest["upstreamUIVersion"] == version
            and sorted(manifest["files"], key=lambda r: r["path"]) == records and (current or legacy),
            "desktop player manifest differs")
    web = resources / "Web"
    require(web.is_dir() and not web.is_symlink(), "invalid web folder")
    actual = set()
    for item in web.rglob("*"):
        require(not item.is_symlink(), "unexpected resource symlink")
        if not item.is_dir():
            actual.add(item.relative_to(web).as_posix())
    require(actual == set(files), "desktop asset set differs")
    for path, data in files.items():
        require((web / path).is_file() and (web / path).read_bytes() == data, "desktop bytes differ at " + path)
    return f"build {build}, {len(files)} files, sha256 {revision}"


def command(path, *args):
    return subprocess.check_output([str(path), *args], stdin=subprocess.DEVNULL, stderr=subprocess.STDOUT,
                                   text=True, timeout=20)


def check_binary(name, path, core_version, ff_version, run=command):
    require(path.is_file() and os.access(path, os.X_OK), "missing executable")
    if name == "framealign":
        version = run(path, "--version").strip()
        require(version == "framealign " + core_version, "unexpected FrameAlign version " + version[:100])
    else:
        version = run(path, "-version").splitlines()[0]
        require(version.split()[:3] == ["ffmpeg", "version", ff_version + "-framealign-" + core_version],
                "wrong FFmpeg/core version " + version[:100])
        active = {cols[1] for line in run(path, "-hide_banner", "-filters").splitlines()
                  if len(cols := line.split()) > 2}
        require(FILTERS <= active, "missing filters " + ", ".join(sorted(FILTERS - active)))
    return version.split(" Copyright")[0]


def check_signature(app, team_id, run=command):
    require(re.fullmatch("[A-Z0-9]{10}", team_id), "invalid Apple team ID")
    run("/usr/bin/codesign", "--verify", "--deep", "--strict", app)
    signature = run("/usr/bin/codesign", "--display", "--verbose=4", app).splitlines()
    require("TeamIdentifier=" + team_id in signature and
            any(line.startswith("Authority=Developer ID Application:") for line in signature),
            "wrong Developer ID signer")
    verdict = run("/usr/sbin/spctl", "--assess", "--type", "execute", "--verbose=4", app)
    require("source=Notarized Developer ID" in verdict.splitlines(), "no notarized Developer ID assessment")
    return "matched Developer ID and notarization assessment"


def check_alias(name, path, prefix, formula_version=None):
    resolved = shutil.which(name)
    require(resolved and Path(resolved).samefile(path), "PATH does not select the ~/bin executable")
    brew = prefix / "bin" / name
    require(brew.is_file() and os.access(brew, os.X_OK) and brew.samefile(path),
            "Homebrew bin and ~/bin do not resolve to the same file")
    require(brew.resolve().is_relative_to((prefix / "Cellar").resolve()), "not installed under Homebrew Cellar")
    if formula_version:
        keg = brew.resolve().relative_to((prefix / "Cellar").resolve())
        require(len(keg.parts) == 4 and keg.parts[0] == name and
                keg.parts[1].split("_")[0] == formula_version and keg.parts[2:] == ("bin", name),
                "wrong Homebrew keg, expected " + name + " " + formula_version)
    return "PATH, ~/bin and Homebrew point to one installed executable"


def audit(args, get=read_public):
    ui = args.ui_revision or args.revision
    spec, raw, files = release_input(args.source, args.revision, ui)
    components = spec["components"]
    print("Checking", spec["tag"], args.revision, "UI", ui)
    failures = []

    def check(key, fn, *values):
        try:
            result = fn(*values)
            print("PASS", key, result, flush=True)
            return result
        except Exception as exc:
            print("FAIL", key, type(exc).__name__, str(exc)[:500], flush=True)
            failures.append(key)

    for name in NAMES:
        path = args.bin_dir / name
        check(name, check_binary, name, path, components["core"]["version"], args.ffmpeg_version)
        # Both formulae follow the native FFmpeg package version. A player-only
        # beta patch keeps the two existing kegs and both published crate pins.
        check("aliases " + name, check_alias, name, path, args.brew_prefix, components["filter"]["version"])
    check("Mac app", check_app, spec, files, args.app, args.desktop_build, ui)
    check("reviewed web files", check_manifest, files, args.site_manifest, args.stage)
    source_digests = None
    if args.source_files:
        source_digests = check("source downloads", check_assets, args.source, args.revision, args.source_files)
    else:
        print("UNTESTED downloaded source ZIP, Compose and SHA256SUMS. Supply --source-files to verify.")
    if args.local_only:
        print("UNTESTED GitHub, Cargo and public site. Local checks only.")
    else:
        tags = component_tags(spec)
        for key, repo in repositories(spec["version"]).items():
            revision = args.revision if key == "videobench" else components[key]["revision"]
            check("GitHub " + repo, check_tag, repo, tags[key], revision, get)
        check("GitHub release", check_release, spec, raw, get, args.release_files, source_digests)
        if args.team_id:
            check("signed Mac app", check_signature, args.app, args.team_id)
        else:
            print("Source distribution only. No public signed Mac package verified.")
        for key in ("core", "filter"):
            check("Cargo " + repositories(spec["version"])[key], check_crate, components[key], get)
        check("homepage and Downloads", check_downloads, spec, get, bool(args.team_id))
        check("public player", check_host, files, get)
    if failures:
        print("INCOMPLETE", ", ".join(failures))
        return 1
    print("Local checks passed." if args.local_only else "Release sync checks passed.")
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True, help="local VideoBench repository")
    parser.add_argument("--revision", required=True, help="reviewed full release commit")
    parser.add_argument("--ui-revision", help="approved player commit, optionally with a browser maintenance pin")
    parser.add_argument("--site-manifest", required=True, type=Path, help="reviewed lab path-to-SHA256 JSON")
    parser.add_argument("--stage", required=True, type=Path, help="reviewed Labs stage/lab with original assets")
    parser.add_argument("--team-id", help="also require this Developer ID team and a notarized installed app")
    parser.add_argument("--source-files", type=Path, help="source ZIP, suite.json, compose.registry.yaml and SHA256SUMS")
    parser.add_argument("--release-files", type=Path, help="downloaded VideoBench-macOS.zip and its published checksum file")
    parser.add_argument("--desktop-build", required=True, help="expected CFBundleVersion")
    parser.add_argument("--app", type=Path, default=Path("/Applications/VideoBench.app"))
    parser.add_argument("--brew-prefix", type=Path, required=True)
    parser.add_argument("--ffmpeg-version", default="9.0.1")
    parser.add_argument("--bin-dir", type=Path, default=Path.home() / "bin", help="trusted local commands to execute")
    parser.add_argument("--local-only", action="store_true", help="diagnose installations without network access")
    try:
        args = parser.parse_args()
        if bool(args.team_id) != bool(args.release_files) or (args.team_id and args.local_only):
            parser.error("public Mac distribution requires --team-id and --release-files on a full run")
        return audit(args)
    except Exception as exc:
        print("INCOMPLETE release input", type(exc).__name__, str(exc)[:500], file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
