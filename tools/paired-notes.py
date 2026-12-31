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
ANSWER = '/videobench/_answer/'
LABS = 'https://ensomnia.net'
STYLES = {
    'plain': 'Use plain, direct English.',
    'scientific': 'Use precise technical terms and distinguish observations from hypotheses.',
    'literary': 'Use flowing, descriptive prose while staying factual.',
    'playful': 'Use a friendly, lightly playful tone while staying factual.',
    'broadcast': 'Brief a master control operator. Lead with the most important reading.',
}
# Defense in depth for the player's measured report and operator question.
# Nothing in these strings is ever opened, executed or used as an address.
PRIVATE_TEXT = re.compile(
    r'\b(?:https?|blob|file|data|s3|ftp|rtsp|srt|udp):|\\|//|(?:^|[^\w])(?:~/|/[\w.]|\.\.?/)'
    r'|\.(?:mov|mp4|mkv|mxf|webm|ts|m2?ts|avi|wav|mp3)\b|[\x00-\x09\x0b-\x1f\x7f\ud800-\udfff]',
    re.I)
FIGURE = re.compile(r'[−+-]?\d+(?:,\d{3})*(?:\.\d+)?(?: ?%)?')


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


class ContextSize(ValueError):
    """Only token counts leave the bounded local error parser."""


def ollama(op, data):
    # Direct loopback transport. No environment proxies, redirects or model pulls.
    conn = HTTPConnection('127.0.0.1', 11434, timeout=4 if op == 'show' else 22)
    try:
        conn.request('POST', '/api/' + op, json.dumps(data), {'Content-Type': 'application/json'})
        response = conn.getresponse()
        if (response.status == 400 and op == 'chat' and data['format']['required'] == ['answer']
                and response.headers.get_content_type() == 'application/json'):
            raw = response.read(1025)
            if len(raw) <= 1024:
                error = object_json(raw).get('error')
                match = isinstance(error, str) and re.fullmatch(
                    r'request \(([1-9]\d{0,7}) tokens?\) exceeds the available context size '
                    r'\(([1-9]\d{0,7}) tokens?\)(?:, try increasing it)?\.?', error, re.ASCII | re.I)
                if match and int(match[1]) > int(match[2]):
                    raise ContextSize(int(match[1]))
            raise ValueError()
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
    return info['capabilities']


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


def valid_request(data):
    if set(data) - {'instructions'} != {'question', 'evidence', 'style'}:
        return False
    if 'instructions' in data:
        instructions = data['instructions']
        if (not isinstance(instructions, str) or not instructions.strip()
                or len(instructions) > 1000 or PRIVATE_TEXT.search(instructions)):
            return False
    question, evidence, style = data['question'], data['evidence'], data['style']
    return (isinstance(style, str) and style in STYLES
            and isinstance(question, str) and len(question) <= 160
            and isinstance(evidence, str) and len(evidence) <= 3200 and bool(evidence.strip())
            and not PRIVATE_TEXT.search(question) and not PRIVATE_TEXT.search(evidence))


def figures(text):
    # Normalize display punctuation without rounding a measurement.
    values = set()
    for number in FIGURE.findall(text):
        value = number.replace('−', '-').replace(',', '').rstrip(' %').lstrip('+')
        if '.' in value:
            value = value.rstrip('0').rstrip('.')
        values.add(value + ('%' if number.endswith('%') else ''))
    return values


ANSWER_LIMIT = 200


def answer_context(messages, minimum=0):
    # Budget each complete message separately, including non-ASCII UTF-8 bytes.
    needed = 80 + ANSWER_LIMIT
    for message in messages:
        text = message['content']
        ascii_bytes = len(text.encode('ascii', 'ignore'))
        needed += 8 + (ascii_bytes + 2) // 3 + len(text.encode()) - ascii_bytes
    for window in (1024, 2048, 4096, 8192, 16384):
        if window >= max(needed, minimum):
            return window
    raise ValueError()  # Never shorten the evidence to fit.


def answer(model, question, evidence, style, instructions=None, *, consent=None):
    # Keep operator text in the user message and outside measured evidence.
    guidance = '\nOperator instructions:\n' + instructions.strip() if instructions else ''
    prompt = ('Explain this video report in two or three short sentences. ' + STYLES[style] +
              ' Use only the supplied measurements. Quote figures exactly. Say what is unknown. '
              'Preview gaps alone cannot prove frame loss. VMAF covers matched pictures only. '
              'Do not claim to have seen the media. Suggest one useful check. No commands, markup or links.')
    # Tiny Qwen can quote every number correctly but reverse the decks or miss
    # the end of a capture. Keep the measured lead verbatim and ask only for a check.
    lead, facts = '', evidence
    if re.match(r'^qwen2\.5:0\.5b(?:-|$)', model, re.I):
        first, *rest = evidence.splitlines()
        if first.startswith('MPEG-TS '):
            tails = [line for line in rest if re.fullmatch(r'TS [AB] · [0-9]+ trailing bytes\.', line)]
            lead = ' '.join([first, *tails])
            facts = ('Check the final packet boundary against the original recording.' if tails else
                     'Compare the program map with the expected audio and video PIDs.')
        elif 'average file bitrate' in first or first.startswith('Preview matched '):
            lead = first
            facts = ('Inspect both previews around an unpaired picture. Frame loss is unproven.'
                     if 'Unpaired pictures' in first else
                     'Compare fine textures and moving edges for visible compression artifacts.')
        if lead:
            question = question.strip() or 'What needs checking?'
            prompt = ('Suggest one practical check in one short sentence. Start with Check, Inspect, Verify or Compare. ' +
                      STYLES[style] + ' Do not name decks, quote numbers, diagnose faults or claim results.')
    field = {'type': 'string'}
    if lead:
        field['pattern'] = r'^(Check|Inspect|Verify|Compare) [^0-9<>]+$'
    messages = [
        {'role': 'system', 'content': prompt},
        {'role': 'user', 'content': 'Question: ' + (question.strip() or 'Summarize the results.') +
            guidance + '\nMeasured evidence:\n' + facts}]
    window = answer_context(messages)
    for attempt in range(2):
        if consent and not consent():
            raise ValueError()
        capabilities = check_model(model)
        if consent and not consent():
            raise ValueError()
        try:
            response = ollama('chat', {
                'model': model, 'stream': False, 'keep_alive': '2m',
                'options': {'temperature': 0, 'num_predict': ANSWER_LIMIT, 'num_ctx': window},
                **({'think': False} if 'thinking' in capabilities else {}),
                'messages': messages,
                'format': {'type': 'object', 'properties': {'answer': field},
                           'required': ['answer'], 'additionalProperties': False}
            })
            break
        except ContextSize as error:
            if attempt:
                raise
            window = answer_context(messages, max(window + 1, error.args[0] + ANSWER_LIMIT))
    message = response.get('message')
    if (response.get('done') is not True or response.get('done_reason') == 'length'
            or not isinstance(message, dict) or message.get('tool_calls')
            or not isinstance(message.get('content'), str)):
        raise ValueError()
    result = object_json(message['content'].encode())
    if set(result) != {'answer'} or not isinstance(result['answer'], str):
        raise ValueError()
    text = result['answer'].strip()
    if (not text or len(text) > 1200 or '<' in text or '>' in text or PRIVATE_TEXT.search(text)
            or not figures(text).issubset(figures(evidence))):
        raise ValueError()
    if lead:
        if (figures(text) or not re.match(r'^(Check|Inspect|Verify|Compare)\b', text, re.I)
                or re.search(r'\b(?:higher|lower|larger|smaller) than\b', text, re.I)):
            raise ValueError()
        text = lead + ' ' + text
        if len(text) > 1200 or '<' in text or '>' in text:
            raise ValueError()
    return text


class Pairing:
    """One invitation per launch. Forget authorization on disconnect or expiry."""

    def __init__(self, model, clock=time.monotonic, *, allow_answers=False):
        self.model = model_name(model)
        self.allow_answers = allow_answers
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
                result = {'token': self.token, 'model': self.model}
                if self.allow_answers:
                    result['answers'] = True
                return 200, result
            if not self.valid(peer, auth):
                return 401, {}
            if path == UNPAIR and not data:
                self.token = None
                return 200, {}
            keys = data.get('keys')
            if path == ANSWER:
                if not self.allow_answers:
                    return 404, {}
                if not valid_request(data):
                    return 400, {}
            elif (path != RANK or len(data) != 1 or not isinstance(keys, list) or not 2 <= len(keys) <= 7
                    or not all(isinstance(key, str) and key in LABELS for key in keys)):
                return 400, {}
            now = self.clock()
            self.recent = [t for t in self.recent if now - t < 60]
            if self.busy or len(self.recent) >= 10:
                return 429, {}
            self.recent.append(now)
            self.busy = True

        def consent():
            with self.lock:
                return self.allow_answers and self.valid(peer, auth)

        try:
            result = ({'answer': answer(self.model, consent=consent, **data)} if path == ANSWER
                      else {'index': rank(self.model, keys)})
        except (OSError, HTTPException, ValueError, RecursionError):
            if path == ANSWER and not consent():
                return 401, {}
            return 503, {}
        finally:
            with self.lock:
                self.busy = False
        with self.lock:
            return (200, result) if self.valid(peer, auth) else (401, {})


class PrivateHandler(Handler):
    def send_error(self, code, message=None, explain=None):
        # Never echo malformed request targets, method names or error details.
        self.reply(code)

    def allowed(self):
        origin = self.headers.get_all('Origin')
        return (self.headers.get_all('Host') == [self.server.host]
                and self.headers.get_all('Sec-Fetch-Site') in (None, ['none'], ['same-origin'])
                and (origin == ['https://' + self.server.host] or (origin is None and self.command != 'POST')))

    def endpoint(self):
        path = self.requestline.split()[1]
        if path in (PAIR, RANK, UNPAIR) or (path == ANSWER and self.server.pairing.allow_answers):
            return path
        return None

    def labs(self):
        return (self.server.allow_labs and self.headers.get_all('Host') == [self.server.host]
                and self.headers.get_all('Origin') == [LABS] and 'Cookie' not in self.headers
                and self.headers.get_all('Sec-Fetch-Site') in (None, ['cross-site'])
                and self.headers.get_all('Sec-Fetch-Mode') in (None, ['cors']))

    def do_OPTIONS(self):
        path = self.endpoint()
        if not path or not self.labs() or self.headers.get_all('Access-Control-Request-Method') != ['POST']:
            return self.reply(403)
        expected = ['content-type'] if path == PAIR else ['authorization', 'content-type']
        requested = self.headers.get_all('Access-Control-Request-Headers', [])
        if (len(requested) != 1 or sorted(h.strip().lower() for h in requested[0].split(',')) != expected
                or 'Authorization' in self.headers or 'Transfer-Encoding' in self.headers
                or self.headers.get_all('Content-Length') not in (None, ['0'])):
            return self.reply(403)
        self.labs_reply = True
        self.reply(200)

    def end_headers(self):
        # Only approved preflights and the four specific JSON actions can opt in.
        if getattr(self, 'labs_reply', False):
            self.send_header('Access-Control-Allow-Origin', LABS)
            self.send_header('Vary', 'Origin')
            if self.command == 'OPTIONS':
                self.send_header('Access-Control-Allow-Methods', 'POST')
                self.send_header('Access-Control-Allow-Headers', 'Content-Type' if self.endpoint() == PAIR
                                 else 'Authorization, Content-Type')
        super().end_headers()

    def do_POST(self):
        private = self.allowed() and self.headers.get_all('Sec-Fetch-Site') in (None, ['same-origin'])
        if not private and not self.labs():
            return self.reply(403)
        path = self.endpoint()
        if not path:
            return self.reply(404)
        self.labs_reply = not private
        limit = 16384 if path == ANSWER else 512
        lengths = self.headers.get_all('Content-Length', [])
        auth = self.headers.get_all('Authorization', [])
        if ('Transfer-Encoding' in self.headers or 'Content-Encoding' in self.headers or len(auth) > 1
                or self.headers.get_all('Content-Type') != ['application/json']
                or len(lengths) != 1 or not re.fullmatch('[0-9]{1,5}', lengths[0]) or int(lengths[0]) > limit):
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
    def __init__(self, address, port, cert, key, model, *, allow_answers=False, allow_labs=False):
        address = private_ip(address)
        self.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.tls.minimum_version = ssl.TLSVersion.TLSv1_2
        self.tls.load_cert_chain(cert, key)
        self.slots = threading.BoundedSemaphore(16)
        self.allow_labs = allow_labs
        self.assets = static_site()
        mime, page = self.assets['/videobench/']
        old = b'<meta name="videobench-queue" content="home">'
        if page.count(old) != 1 or page.count(b"connect-src 'self'") != 1:
            raise ValueError()
        page = page.replace(old, b'<meta name="videobench-queue" content="static">\n'
                                b'<meta name="videobench-pairing" content="same-origin">')
        self.assets['/videobench/'] = self.assets['/videobench/index.html'] = (mime, page)
        self.pairing = Pairing(model, allow_answers=allow_answers)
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
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument('--bind', required=True, type=private_ip, help='One private IPv4 address or 127.0.0.1')
    cli.add_argument('--port', default=8443, type=int)
    cli.add_argument('--model', required=True, type=model_name)
    cli.add_argument('--allow-answers', action='store_true',
                     help='Let the paired browser manually send a question and measured report to the local model')
    cli.add_argument('--allow-labs', action='store_true',
                     help='Allow pairing from https://ensomnia.net using this HTTPS server and the one-time code')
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
        with PrivateServer(args.bind, args.port, args.cert, args.key, args.model,
                           allow_answers=args.allow_answers, allow_labs=args.allow_labs) as server:
            print(f'https://{server.host}/videobench/#gsi', file=sys.stderr)
            if args.allow_labs:
                print(f'Pairing from {LABS} enabled. Server address https://{server.host}', file=sys.stderr)
            if args.allow_answers:
                print('Answers enabled. This computer can receive the paired device’s questions and measurements.',
                      file=sys.stderr)
            print(f'One-time code {server.pairing.code} · valid for 5 minutes. Stop with Control-C.', file=sys.stderr)
            server.serve_forever()
    except (OSError, ValueError):
        cli.error('Check the certificate, key, private address, port and player assets.')
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
