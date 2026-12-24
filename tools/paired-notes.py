#!/usr/bin/env python3
# SPDX-License-Identifier: LGPL-2.1-or-later
"""Opt-in private HTTPS VideoBench for one paired browser and one local model."""
import argparse
from http.client import HTTPConnection, HTTPException
from http.server import ThreadingHTTPServer
from ipaddress import IPv4Address, IPv4Network
import json
from pathlib import Path
import re
import secrets
import ssl
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from serve import Handler, static_site


LABELS = {
    'noPairs': 'No matching pictures found', 'gap': 'Unpaired preview pictures',
    'aligned': 'Preview pictures aligned', 'audio': 'Two soundtracks available for a drift check',
    'muxError': 'Transport errors detected', 'muxClear': 'No transport errors detected',
    'tail': 'Incomplete final packet', 'qualityGap': 'Quality score omits unmatched pictures',
    'quality': 'Quality score available',
}
PRIVATE = tuple(map(IPv4Network, ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.1/32')))
PAIR, RANK, UNPAIR = ('/videobench/_' + name + '/' for name in ('pair', 'rank', 'unpair'))


def private_ip(value):
    ip = IPv4Address(value)
    if not any(ip in network for network in PRIVATE):
        raise ValueError('Choose a private IPv4 address or 127.0.0.1.')
    return str(ip)


def model_name(name):
    if (not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._-]{0,85}(:[a-zA-Z0-9._-]{1,40})?', name)
            or '..' in name or 'cloud' in name.lower()):
        raise ValueError('Choose a local model tag.')
    return name


def object_json(raw):
    def unique(pairs):
        result = dict(pairs)
        if len(result) != len(pairs):
            raise ValueError()
        return result
    data = json.loads(raw.decode('utf-8'), object_pairs_hook=unique)
    if not isinstance(data, dict):
        raise ValueError()
    return data


def ollama(op, data):
    # Direct loopback transport. No environment proxies, redirects or model pulls.
    conn = HTTPConnection('127.0.0.1', 11434, timeout=4 if op == 'show' else 22)
    try:
        conn.request('POST', '/api/' + op, json.dumps(data), {'Content-Type': 'application/json'})
        response = conn.getresponse()
        if response.status != 200 or response.headers.get_content_type() != 'application/json':
            raise ValueError()
        raw = response.read(524289)
        if len(raw) > 524288:
            raise ValueError()
        return object_json(raw)
    finally:
        conn.close()


def check_model(model):
    info = ollama('show', {'model': model_name(model)})
    details = info.get('details')
    if (not isinstance(details, dict) or details.get('format') != 'gguf'
            or not isinstance(info.get('capabilities'), list) or 'completion' not in info['capabilities']
            or any(info.get(k) for k in ('remote_host', 'remote_model', 'cloud', 'remote'))):
        raise ValueError()


def rank(model, keys):
    check_model(model)  # Repeat the check in case the local tag was replaced.
    choices = '\n'.join(f'{i}. {LABELS[key]}' for i, key in enumerate(keys))
    response = ollama('chat', {
        'model': model, 'stream': False, 'keep_alive': '2m',
        'options': {'temperature': 0, 'num_predict': 32, 'num_ctx': 1024},
        'messages': [{'role': 'user', 'content':
            'Choose a fault, partial packet or gap before normal results. Return its integer index.\n' + choices}],
        'format': {'type': 'object', 'properties': {'index': {
            'type': 'integer', 'enum': list(range(len(keys)))}},
            'required': ['index'], 'additionalProperties': False}
    })
    message = response.get('message')
    if (response.get('done') is not True or not isinstance(message, dict)
            or not isinstance(message.get('content'), str)):
        raise ValueError()
    answer = object_json(message['content'].encode())
    index = answer.get('index')
    if len(answer) != 1 or type(index) is not int or not 0 <= index < len(keys):
        raise ValueError()
    return index


class Pairing:
    """One invitation per launch. Forget authorization on disconnect or expiry."""

    def __init__(self, model, clock=time.monotonic):
        self.model = model_name(model)
        self.clock = clock
        self.lock = threading.Lock()
        self.code = f'{secrets.randbelow(100000000):08}'
        self.until = clock() + 300
        self.tries = 5
        self.client = self.token = None
        self.recent = []
        self.busy = False

    def valid(self, peer, auth):
        if self.clock() >= self.until:
            self.token = None
        return (self.token is not None and peer == self.client and auth.isascii()
                and secrets.compare_digest(auth, 'Bearer ' + self.token))

    def dispatch(self, peer, path, auth, data):
        with self.lock:
            if path == PAIR:
                code = data.get('code')
                if auth or len(data) != 1 or not isinstance(code, str) or not re.fullmatch('[0-9]{8}', code):
                    return 400, {}
                if self.clock() >= self.until or self.code is None:
                    return 410, {}
                if not self.tries:
                    return 429, {}
                self.tries -= 1
                if not secrets.compare_digest(code, self.code):
                    return (401 if self.tries else 429), {}
                self.client, self.code = peer, None
                self.token = secrets.token_urlsafe(32)
                self.until = self.clock() + 1800
                return 200, {'token': self.token, 'model': self.model}
            if not self.valid(peer, auth):
                return 401, {}
            if path == UNPAIR and not data:
                self.token = None
                return 200, {}
            keys = data.get('keys')
            if (path != RANK or len(data) != 1 or not isinstance(keys, list) or not 2 <= len(keys) <= 7
                    or not all(isinstance(key, str) and key in LABELS for key in keys)):
                return 400, {}
            now = self.clock()
            self.recent = [t for t in self.recent if now - t < 60]
            if self.busy or len(self.recent) >= 10:
                return 429, {}
            self.recent.append(now)
            self.busy = True
        try:
            index = rank(self.model, keys)
        except (OSError, HTTPException, ValueError, RecursionError):
            return 503, {}
        finally:
            with self.lock:
                self.busy = False
        with self.lock:
            return (200, {'index': index}) if self.valid(peer, auth) else (401, {})


class PrivateHandler(Handler):
    def send_error(self, code, message=None, explain=None):
        # Never echo malformed request targets, method names or error details.
        self.reply(code)

    def allowed(self):
        origin = self.headers.get_all('Origin')
        return (self.headers.get_all('Host') == [self.server.host]
                and self.headers.get_all('Sec-Fetch-Site') in (None, ['none'], ['same-origin'])
                and (origin == ['https://' + self.server.host] or (origin is None and self.command != 'POST')))

    def do_POST(self):
        if not self.allowed() or self.headers.get_all('Sec-Fetch-Site') not in (None, ['same-origin']):
            return self.reply(403)
        path = self.requestline.split()[1]
        if path not in (PAIR, RANK, UNPAIR):
            return self.reply(404)
        lengths = self.headers.get_all('Content-Length', [])
        auth = self.headers.get_all('Authorization', [])
        if ('Transfer-Encoding' in self.headers or 'Content-Encoding' in self.headers or len(auth) > 1
                or self.headers.get_all('Content-Type') != ['application/json']
                or len(lengths) != 1 or not re.fullmatch('[0-9]{1,3}', lengths[0]) or int(lengths[0]) > 512):
            return self.reply(400)
        try:
            body = self.rfile.read(int(lengths[0]))
            if len(body) != int(lengths[0]):
                return self.reply(400)
            data = object_json(body)
        except (ValueError, RecursionError):
            return self.reply(400)
        status, result = self.server.pairing.dispatch(self.client_address[0], path, auth[0] if auth else '', data)
        self.reply(status, json.dumps(result).encode())


class PrivateServer(ThreadingHTTPServer):
    def __init__(self, address, port, cert, key, model):
        address = private_ip(address)
        self.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.tls.minimum_version = ssl.TLSVersion.TLSv1_2
        self.tls.load_cert_chain(cert, key)
        self.slots = threading.BoundedSemaphore(16)
        self.assets = static_site()
        mime, page = self.assets['/videobench/']
        old = b'<meta name="videobench-queue" content="home">'
        if page.count(old) != 1 or page.count(b"connect-src 'self'") != 1:
            raise ValueError()
        page = page.replace(old, b'<meta name="videobench-queue" content="static">\n'
                                b'<meta name="videobench-pairing" content="same-origin">')
        self.assets['/videobench/'] = self.assets['/videobench/index.html'] = (mime, page)
        self.pairing = Pairing(model)
        super().__init__((address, port), PrivateHandler)
        self.host = address if self.server_port == 443 else f'{address}:{self.server_port}'

    def verify_request(self, request, client_address):
        return any(IPv4Address(client_address[0]) in network for network in PRIVATE) and self.slots.acquire(False)

    def process_request_thread(self, request, client_address):
        try:
            request.settimeout(6)
            with self.tls.wrap_socket(request, server_side=True) as secure:
                self.finish_request(secure, client_address)
        except OSError:
            pass
        finally:
            request.close()
            self.slots.release()

    def handle_error(self, request, client_address):
        pass  # No request details in logs.


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--bind', required=True, type=private_ip, help='One private IPv4 address or 127.0.0.1')
    cli.add_argument('--port', default=8443, type=int)
    cli.add_argument('--model', required=True, type=model_name)
    cli.add_argument('--cert', required=True)
    cli.add_argument('--key', required=True)
    args = cli.parse_args()
    if not 1 <= args.port <= 65535 or args.port == 11434:
        cli.error('Choose a valid port separate from Ollama.')
    if not sys.stderr.isatty():
        cli.error('Start in a private terminal to receive your pairing code.')
    try:
        check_model(args.model)
    except (OSError, HTTPException, ValueError, RecursionError):
        cli.error('Check the local Ollama model. An installed GGUF text model is required.')
    try:
        with PrivateServer(args.bind, args.port, args.cert, args.key, args.model) as server:
            print(f'https://{server.host}/videobench/#gsi', file=sys.stderr)
            print(f'One-time code {server.pairing.code} · valid for 5 minutes. Stop with Control-C.', file=sys.stderr)
            server.serve_forever()
    except (OSError, ValueError):
        cli.error('Check the certificate, key, private address, port and player assets.')
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
