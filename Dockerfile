FROM docker.io/library/python:3.13-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7
LABEL org.opencontainers.image.source="https://github.com/groovybits/videobench" \
      org.opencontainers.image.title="Ensomnia Labs VideoBench" \
      org.opencontainers.image.description="Browser video comparison and local job queue" \
      org.opencontainers.image.documentation="https://github.com/groovybits/videobench/blob/main/HOME.md"
WORKDIR /app
COPY tools/serve.py tools/verify.py ./tools/
COPY lab/ ./lab/
ENV VIDEOBENCH_JOBS=1 VIDEOBENCH_PORT=8080
USER 65532:65532
# Fail during image construction if the Docker context omitted a player asset.
RUN python3 -B -c "from tools.serve import static_site; static_site()"
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=4s --retries=3 \
    CMD ["python3","-B","-c","from http.client import HTTPConnection; import os,sys; c=HTTPConnection('127.0.0.1',8080,timeout=3); c.request('HEAD','/videobench/',headers={'Host':'127.0.0.1:'+os.environ['VIDEOBENCH_PORT']}); sys.exit(c.getresponse().status != 200)"]
ENTRYPOINT ["python3","-B","-u","tools/serve.py","--container"]
