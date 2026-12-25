"""Exercise a synthetic chart and two raw video revisions in offline object storage.

Set POST_SHOT=chart- when running node tests/ui/share-comparison.cjs.
In a Linux test container with networking disabled, boto3 installed, MinIO on
PATH and no host mounts, run python3 check_minio_access.py chart-card.png.
Only the generated PNG is needed. No endpoint, account or bucket is accepted.

These checks model a recipient opening a hosted chart. VideoBench does not
publish the object or manage the storage provider's access settings. Temporary
download URLs stay inside this test, never in the public post or the chart.
"""

import json
import os
import secrets
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
from contextlib import closing, contextmanager
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import urlsplit

import boto3
from botocore.config import Config


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def fetch(port, path):
    connection = HTTPConnection("127.0.0.1", port, timeout=4)
    try:
        connection.request("GET", path)
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


@contextmanager
def isolated_store():
    require(sys.platform == "linux" and {n for _, n in socket.if_nameindex()} == {"lo"},
            "Use a network-disabled Linux test container")
    binary = shutil.which("minio")
    require(binary, "Install MinIO in the test container")
    with tempfile.TemporaryDirectory() as home:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        address = f"127.0.0.1:{port}"
        user, password = secrets.token_hex(9), secrets.token_hex(24)
        env = dict(HOME=home, MINIO_ROOT_USER=user, MINIO_ROOT_PASSWORD=password,
                   MINIO_BROWSER="off", MINIO_UPDATE="off", MINIO_CALLHOME_ENABLE="off",
                   GOMAXPROCS="2")
        process = subprocess.Popen(
            [binary, "server", "--quiet", "--address", address, f"{home}/data"],
            env=env, cwd=home, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        try:
            deadline = time.monotonic() + 20
            while True:
                require(process.poll() is None, "MinIO exited at startup")
                try:
                    if fetch(port, "/minio/health/ready")[0] == 200:
                        break
                except OSError:
                    pass
                require(time.monotonic() < deadline, "MinIO was not ready")
                time.sleep(0.1)
            require(process.poll() is None, "MinIO stopped before the check")
            with closing(boto3.client(
                "s3", endpoint_url=f"http://{address}", region_name="us-east-1",
                aws_access_key_id=user, aws_secret_access_key=password,
                config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                              proxies={}, retries={"max_attempts": 0},
                              connect_timeout=3, read_timeout=5),
            )) as client:
                yield client, port
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def exercise(client, port, chart):
    bucket = "review-" + secrets.token_hex(8)
    card = "review/card.png"
    private = "review/notes.txt"
    client.create_bucket(Bucket=bucket)
    client.put_object(Bucket=bucket, Key=card, Body=chart, ContentType="image/png")
    client.put_object(Bucket=bucket, Key=private, Body=b"synthetic caption and reviewer note")

    def ticket(key, seconds):
        url = urlsplit(client.generate_presigned_url(
            "get_object", Params={"Bucket": bucket, "Key": key}, ExpiresIn=seconds))
        return url.path + "?" + url.query

    # Two tiny 16x16 YUV420 pictures with equal file sizes and different luma.
    media = "review/preview.yuv"
    first, second = (bytes([level]) * 256 + bytes([128]) * 128 for level in (32, 192))
    client.put_object(Bucket=bucket, Key=media, Body=first)

    def check_private():
        require(fetch(port, f"/{bucket}/")[0] == 403, "Unexpected directory access")
        require(fetch(port, f"/{bucket}/{private}")[0] == 403, "Notes were visible")
        require(fetch(port, f"/{bucket}/{media}")[0] == 403, "Preview was public")

    path = f"/{bucket}/{card}"
    check_private()
    require(fetch(port, path)[0] == 403, "Fresh chart was visible")
    # Allow only the disposable card, then withdraw anonymous permission.
    policy = {"Version": "2012-10-17", "Statement": [{
        "Effect": "Allow", "Principal": {"AWS": ["*"]}, "Action": ["s3:GetObject"],
        "Resource": [f"arn:aws:s3:::{bucket}/{card}"],
    }]}
    client.put_bucket_policy(Bucket=bucket, Policy=json.dumps(policy))
    require(fetch(port, path) == (200, chart), "Recipient chart differs")
    check_private()
    longer = ticket(card, 90)
    client.delete_bucket_policy(Bucket=bucket)
    require(fetch(port, path)[0] == 403, "Anonymous access survived withdrawal")

    # Removing public read access does not invalidate an existing signed URL.
    short = ticket(card, 2)
    require(fetch(port, short) == (200, chart), "Temporary chart unavailable")
    time.sleep(3)
    require(fetch(port, short)[0] == 403, "Expired link still worked")
    require(fetch(port, longer) == (200, chart), "Unexpired link unavailable")

    # In this unversioned store a live URL follows the object key. Reusing
    # that key after withdrawal can expose a replacement to the old recipient.
    preview = ticket(media, 90)
    require(fetch(port, preview) == (200, first), "Original preview differs")
    client.delete_object(Bucket=bucket, Key=media)
    require(fetch(port, preview)[0] == 404, "Withdrawn preview still available")
    client.put_object(Bucket=bucket, Key=media, Body=second)
    require(fetch(port, preview) == (200, second), "Expected the replacement at the reused key")
    check_private()
    client.delete_object(Bucket=bucket, Key=media)
    replacement = "review/preview-v2.yuv"
    client.put_object(Bucket=bucket, Key=replacement, Body=second)
    require(fetch(port, preview)[0] == 404, "Old link reached a new key")
    require(fetch(port, f"/{bucket}/{replacement}")[0] == 403, "Replacement was public")
    require(fetch(port, ticket(replacement, 90)) == (200, second), "New preview differs")

    # Withdrawing an object invalidates the old link only while its key stays
    # unused. Restore under a new key without reopening the old link.
    client.delete_object(Bucket=bucket, Key=card)
    restored = "review/restored.png"
    client.put_object(Bucket=bucket, Key=restored, Body=chart, ContentType="image/png")
    require(fetch(port, longer)[0] == 404, "Withdrawn link still returned the card")
    require(fetch(port, f"/{bucket}/{restored}")[0] == 403, "Restored chart was public")
    with closing(client.get_object(Bucket=bucket, Key=restored)["Body"]) as body:
        require(body.read() == chart, "Restored chart differs")
    check_private()


if __name__ == "__main__":
    require(len(sys.argv) == 2, "Pass only the synthetic chart PNG")
    png = Path(sys.argv[1]).read_bytes()
    require(png.startswith(b"\x89PNG\r\n\x1a\n") and
            png[12:24] == struct.pack(">4sII", b"IHDR", 1200, 675),
            "Expected the generated comparison chart")
    with isolated_store() as store:
        exercise(*store, png)
    print("PASS isolated MinIO chart, signed-out access, private notes, expiry, key reuse, media revisions and restore")
