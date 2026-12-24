# Build from the VideoBench root. This image is a local CLI, with no web server.
FROM docker.io/library/debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS build
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential ca-certificates curl git meson nasm ninja-build patch \
    pkg-config python3 rustc xxd xz-utils && rm -rf /var/lib/apt/lists/*
WORKDIR /build

# The v3.2.1 tag still reports 3.2.0 in JSON. Pin the source and explicit SDR model.
RUN curl -fsSL https://github.com/Netflix/vmaf/archive/refs/tags/v3.2.1.tar.gz -o vmaf.tar.gz \
    && echo '5df7386911bc15fd1ca783132528748d219768ae4fc5f8e0b61184f041648092  vmaf.tar.gz' | sha256sum -c - \
    && tar -xzf vmaf.tar.gz \
    && meson setup vmaf-build vmaf-3.2.1/libvmaf --prefix=/opt/vmaf --libdir=lib \
         --buildtype=release --default-library=shared \
    && meson compile -C vmaf-build -j 2 && meson install -C vmaf-build \
    && install -Dm644 vmaf-3.2.1/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json \
         /opt/vmaf/share/libvmaf/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json \
    && echo 'e4cf8c147e1368b35497d772920bc92f98c1ad7853c1033d8a836947f427140e  /opt/vmaf/share/libvmaf/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json' | sha256sum -c -

# Read exact research commits from the same lock as the browser release.
COPY suite.json .
RUN set -eu; for component in core filter; do \
      case "$component" in core) repo=framealign ;; filter) repo=ffmpeg-phalign ;; esac; \
      rev=$(python3 -c 'import json,sys; print(json.load(open("suite.json"))["components"][sys.argv[1]]["revision"])' "$component"); \
      echo "$rev" | grep -Eq '^[0-9a-f]{40}$'; \
      git init -q "$component"; \
      git -C "$component" fetch --depth=1 "https://github.com/groovybits/$repo.git" "$rev"; \
      git -C "$component" checkout --detach FETCH_HEAD; \
      test "$(git -C "$component" rev-parse HEAD)" = "$rev"; \
    done

# The pinned script checks the FFmpeg 9.0.1 tarball hash and builds the Rust archive.
ENV PKG_CONFIG_PATH=/opt/vmaf/lib/pkgconfig LD_LIBRARY_PATH=/opt/vmaf/lib
RUN JOBS=2 sh filter/build-bridge.sh /build/core \
      --enable-libvmaf --enable-filter=libvmaf \
      --enable-decoder=hevc,vp9,mpeg4 --enable-parser=hevc,vp9,mpeg4video \
    && install -m 755 filter/build.*/ffmpeg-9.0.1/ffmpeg /usr/local/bin/ffmpeg-phalign

FROM docker.io/library/debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /opt/vmaf/lib/libvmaf.so* /usr/local/lib/
COPY --from=build /opt/vmaf/share/libvmaf/model/vmaf_v1.0.16/vmaf_v1.0.16_3d0h.json /opt/vmaf/share/libvmaf/model/vmaf_v1.0.16/
COPY --from=build /usr/local/bin/ffmpeg-phalign /usr/local/bin/
COPY tools/inspect_video.py tools/native/run.sh /opt/analysis/
RUN ldconfig && ffmpeg-phalign -hide_banner -filters > /tmp/filters \
    && for name in framealign phalign audioalign avalign libvmaf; do \
         grep " $name " /tmp/filters || exit 1; done \
    && ffmpeg-phalign -hide_banner -h filter=framealign | grep -w cli_defaults \
    && ffmpeg -hide_banner -filters > /tmp/filters \
    && for name in blackdetect blackframe freezedetect blockdetect signalstats; do \
         grep " $name " /tmp/filters || exit 1; done && rm /tmp/filters
WORKDIR /work
USER 65532:65532
ENTRYPOINT ["/bin/sh", "/opt/analysis/run.sh"]
