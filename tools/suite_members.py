"""Release names and the stable repository IDs used since Beta 8."""
import re

ACTIVE = {"videobench": "videobench", "core": "framealign",
          "filter": "ffmpeg-phalign", "gallery": "tapedeck"}


NAMES = {"videobench": "VideoBench", "gallery": "TapeDeck",
         "core": "FrameAlign", "filter": "FFmpeg PHAlign"}


def release_stage(version):
    # Decimal tasks within a beta never produce a second release.
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-(?:alpha|beta|rc)\.[0-9]+)?", version):
        return None
    return version.split("-")[1].split(".")[0] if "-" in version else "stable"


def repositories(version):
    if re.fullmatch(r"0\.2\.0-(?:alpha\.\d+|beta\.[1-7](?:\.[1-9][0-9]*)?)", version):
        raise ValueError("Use the verification tools in the original tag for releases before Beta 8")
    members = ACTIVE.copy()
    if version.split("-")[0] in ("0.2.0", "0.2.1", "0.2.2"):
        members["gallery"] = "hls-video-gallery"
    return members
