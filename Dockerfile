# One image. Start the local player or explicitly select a bounded receiver job.
FROM docker.io/library/debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979 AS build
RUN apt-get update && apt-get install -y --no-install-recommends rustc gcc libc6-dev \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY tools/transport-iat/main.rs tools/transport-iat/lib.rs tools/transport-iat/take.rs ./
RUN rustc --edition=2021 -D warnings -O -C strip=symbols main.rs -o transport-iat

FROM docker.io/library/debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979
LABEL org.opencontainers.image.source="https://github.com/groovybits/videobench" \
      org.opencontainers.image.title="VideoBench" \
      org.opencontainers.image.description="Browser bench, local queue and bounded MPEG-TS receiver with SRT, HLS, RTSP, UDP and RTP"
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 ffmpeg libsrt1.5-gnutls \
    && rm -rf /var/lib/apt/lists/* \
    && ffprobe -hide_banner -protocols > /tmp/protocols \
    && grep -qx '  fd' /tmp/protocols && grep -qx '  srt' /tmp/protocols && rm /tmp/protocols
COPY --from=build /build/transport-iat /usr/local/bin/
COPY tools/live-sample/arrivals.html tools/live-sample/receiver.sh tools/live-sample/sample.py tools/live-sample/test_srt.py /opt/live/
COPY tools/transport-iat/loopback.py /opt/live/
WORKDIR /app
COPY tools/serve.py tools/verify.py tools/udp_signal.py ./tools/
COPY tools/package-variants.py tools/delivery_sources.py tools/delivery_playlist.py ./tools/
COPY tools/encode-variants.py tools/framealign-lab tools/variant-queue.py tools/queue-tape.py ./tools/
COPY tools/worker-panel/ ./tools/worker-panel/
RUN install -d -m 0700 -o 65532 -g 65532 /jobs
COPY lab/ ./lab/
# Restricted host umasks can otherwise leave the non-root player unable to
# read its own bundled assets. Only change files copied into the image.
RUN chmod -R a+rX /app/tools /app/lab /opt/live
ARG VIDEOBENCH_REVISION
ENV VIDEOBENCH_JOBS=1 VIDEOBENCH_PORT=8080 VIDEOBENCH_REVISION=${VIDEOBENCH_REVISION}
USER 65532:65532
RUN python3 -IB tools/package-variants.py --help >/dev/null
RUN python3 -IB tools/variant-queue.py --help >/dev/null && python3 -IB tools/queue-tape.py --help >/dev/null
# Fail during image construction if the Docker context omitted a player asset.
RUN python3 -B -c "from tools.serve import static_site; static_site()"
EXPOSE 8080
RUN python3 -IB -c "import runpy; runpy.run_path('/opt/live/sample.py')['avio']()"
HEALTHCHECK --interval=30s --timeout=5s --start-period=4s --retries=3 \
    CMD ["python3","-B","-c","from http.client import HTTPConnection; import os,sys; c=HTTPConnection('127.0.0.1',8080,timeout=3); c.request('HEAD','/videobench/',headers={'Host':'127.0.0.1:'+os.environ['VIDEOBENCH_PORT']}); sys.exit(c.getresponse().status != 200)"]
ENTRYPOINT ["/bin/sh", "/opt/live/receiver.sh"]
CMD ["player"]
