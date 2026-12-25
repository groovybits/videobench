#!/bin/sh
set -eu
umask 077
case "${1:-}" in
  player) shift; exec python3 -B -u /app/tools/serve.py --container "$@" ;;
  jobs) shift; exec python3 -IB -u /app/tools/variant-queue.py "$@" ;;
  package) shift; exec python3 -IB -u /app/tools/package-variants.py "$@" ;;
  tape) shift; exec python3 -IB -u /app/tools/queue-tape.py "$@" ;;
  --help|-h|'')
    echo 'VideoBench · player (default) | jobs | tape | package | viewer (output HTML) | self-test | receiver'
    echo 'jobs init | worker | status | cancel | retry · tape export | verify | open'
    echo 'package --queue /jobs/NAME --output /jobs/NEW  adaptive HLS and continuous TS'
    echo 'player --variant-queue /jobs/NAME  monitor one initialized local sweep'
    echo 'srt | hls | rtsp  --connect --seconds 5 --output /work/sample.ts   (address on stdin)'
    echo '                  add --monitor for live TS counters, Ctrl-C to keep a rolling clip'
    echo 'udp | rtp  --listen IPv4:port --seconds 5 --sample /work/sample.ts [--progress yes]'
    echo '           replace --seconds 5 with --monitor yes --progress yes and press Return to stop'
    echo 'self-test   generated SRT, UDP and RTP on loopback'
    ;;
  srt|hls|rtsp) exec python3 -IB /opt/live/sample.py "$@" ;;
  udp|rtp) mode=$1; shift; exec transport-iat --mode "$mode" "$@" ;;
  viewer) exec cat /opt/live/arrivals.html ;;
  self-test)
    python3 -IB /opt/live/test_srt.py
    exec python3 -IB /opt/live/loopback.py /usr/local/bin/transport-iat
    ;;
  *) echo 'Choose player, jobs, tape, srt, hls, rtsp, udp or rtp. See --help.' >&2; exit 2 ;;
esac
