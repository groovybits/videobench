"""Release names and the stable repository IDs used since Beta 8."""
import re

ACTIVE = {"videobench": "videobench", "core": "framealign",
          "filter": "ffmpeg-phalign", "gallery": "hls-video-gallery"}


NAMES = {"videobench": "GroovyVideoBench", "gallery": "TapeDeck",
         "core": "FrameAlign", "filter": "FFmpeg PHAlign"}


def release_stage(version):
    # A player fix can add one numeric revision to a beta (e.g. beta.8.1).
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+(?:-(?:(?:alpha|rc)\.[0-9]+|beta\.[0-9]+(?:\.[1-9][0-9]*)?))?", version):
        return None
    return version.split("-")[1].split(".")[0] if "-" in version else "stable"


def repositories(version):
    if re.fullmatch(r"0\.2\.0-(?:alpha\.\d+|beta\.[1-7](?:\.[1-9][0-9]*)?)", version):
        raise ValueError("Use the verification tools in the original tag for releases before Beta 8")
    return ACTIVE.copy()
