"""Active components and historical manifest compatibility."""
import re

ACTIVE = {"videobench": "videobench", "core": "framealign",
          "filter": "ffmpeg-phalign", "gallery": "hls-video-gallery"}


def repositories(version):
    members = ACTIVE.copy()
    if re.fullmatch(r"0\.2\.0-(?:alpha\.\d+|beta\.[1-7])", version):
        members["rog"] = "ffmpeg-roguedetect"
    return members
