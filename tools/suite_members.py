"""Release names and the stable repository IDs used since Beta 8."""
import re

ACTIVE = {"videobench": "videobench", "core": "framealign",
          "filter": "ffmpeg-phalign", "gallery": "tapedeck"}


NAMES = {"videobench": "VideoBench", "gallery": "TapeDeck",
         "core": "FrameAlign", "filter": "FFmpeg PHAlign"}


def release_stage(version):
    # Decimal tasks within a beta never produce a second release.
    number = r"(?:0|[1-9][0-9]*)"
    if not isinstance(version, str) or not re.fullmatch(
            rf"{number}\.{number}\.{number}(?:-(?:alpha|beta|rc)\.{number})?", version):
        return None
    return version.split("-")[1].split(".")[0] if "-" in version else "stable"


def repositories(version):
    if re.fullmatch(r"0\.2\.0-(?:alpha\.\d+|beta\.[1-7](?:\.[1-9][0-9]*)?)", version):
        raise ValueError("Use the verification tools in the original tag for releases before Beta 8")
    members = ACTIVE.copy()
    if version.split("-")[0] in ("0.2.0", "0.2.1", "0.2.2"):
        members["gallery"] = "hls-video-gallery"
    return members


def component_tags(spec):
    """Resolve public refs independently of the immutable commit pins."""
    version = spec["version"]
    stage = release_stage(version)
    if not stage or spec["tag"] != "suite-v" + version:
        raise ValueError("Invalid suite version or tag")
    tags = dict.fromkeys(repositories(version), spec["tag"])
    # Earlier suites and prereleases use a coordinated tag even when the
    # package versions differ. Stable suites from 1.4 can reuse older releases.
    if stage != "stable":
        return tags
    suite_version = tuple(map(int, version.split(".")))
    if suite_version < (1, 4, 0):
        return tags
    for key in tags:
        if key == "videobench":
            continue
        component = spec["components"][key].get("version")
        if release_stage(component) != "stable":
            raise ValueError("Invalid stable version for " + key)
        if tuple(map(int, component.split("."))) > suite_version:
            raise ValueError("Component newer than suite: " + key)
        tags[key] = "suite-v" + component
    return tags
