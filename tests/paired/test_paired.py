# SPDX-License-Identifier: LGPL-2.1-or-later
"""Temporary HTTPS loopback and simulated local model. No Ollama or user data."""
from http.client import HTTPSConnection
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
import ssl
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

spec = spec_from_file_location('paired', Path(__file__).resolve().parents[2] / 'tools/paired-notes.py')
paired = module_from_spec(spec)
spec.loader.exec_module(paired)
LOCAL = '127.0.0.1'
MODEL = 'test:latest'
KEYS = {'keys': ['muxClear', 'tail']}
SHOW = {'details': {'format': 'gguf'}, 'capabilities': ['completion']}
CHAT = {'done': True, 'message': {'content': '{"index":1}'}}
QUESTION = {'question': 'How did the encode compare?', 'evidence': '1,250 pairs.\n80.0% coverage.',
            'style': 'broadcast'}
REPLY = {'answer': 'Check the gaps. Preview coverage was 80% over 1250 pairs.'}
TEXT = {'done': True, 'message': {'content': json.dumps(REPLY)}}


def certificate(root):
    cert, key, cfg = (root / name for name in ('cert.pem', 'key.pem', 'config.cnf'))
    cfg.write_text('[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n'
                   '[dn]\nCN=127.0.0.1\n[ext]\nsubjectAltName=IP:127.0.0.1\n')
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                    '-config', cfg, '-out', cert, '-keyout', key], check=True, capture_output=True)
    return cert, key


class TestPrivate(unittest.TestCase):
    def test_answer_context(self):
        def size(*texts):
            return paired.answer_context([{'content': text} for text in texts])

        # One message has 80 + 200 + 8 overhead. Round ASCII per message.
        for limit in (1024, 2048, 4096, 8192, 16384):
            exact = 'a' * ((limit - 288) * 3)
            self.assertEqual(size(exact), limit)
            if limit < 16384:
                self.assertEqual(size(exact + 'a'), limit * 2)
        with self.assertRaises(ValueError):
            size(exact + 'a')
        self.assertEqual(size('a' * (727 * 3), 'x'), 1024)
        self.assertEqual(size('a' * (727 * 3 + 1), 'x'), 2048)
        self.assertEqual(size('a' * (730 * 3) + 'é🌐'), 1024)
        self.assertEqual(size('a' * (730 * 3 + 1) + 'é🌐'), 2048)

    @patch.object(paired, 'HTTPConnection')
    def test_answer_context_retry(self, connection):
        def http(body, status=200):
            response = Mock(status=status)
            response.headers.get_content_type.return_value = 'application/json'
            response.read.return_value = json.dumps(body).encode()
            return response

        def context(count=1586):
            return {'error': f'request ({count} tokens) exceeds the available context size (1024 tokens), try increasing it'}

        def attempt(responses, data=QUESTION):
            connection.reset_mock()
            conn = connection.return_value
            conn.getresponse.side_effect = responses
            session = paired.Pairing(MODEL, allow_answers=True)
            _, result = session.dispatch(LOCAL, paired.PAIR, '', {'code': session.code})
            reply = session.dispatch(LOCAL, paired.ANSWER, 'Bearer ' + result['token'], data)
            calls = [(c.args[1], json.loads(c.args[2])) for c in conn.request.call_args_list]
            self.assertEqual(len(session.recent), 1)
            return reply, calls

        for tokens, target in [(1586, 2048), (1900, 4096), (16184, 16384)]:
            reply, calls = attempt([http(SHOW), http(context(tokens), 400), http(SHOW), http(TEXT)])
            self.assertEqual(reply, (200, REPLY))
            self.assertEqual([op for op, _ in calls], ['/api/show', '/api/chat'] * 2)
            first, retry = calls[1][1], calls[3][1]
            self.assertEqual(first['options'], {'temperature': 0, 'num_ctx': 1024, 'num_predict': 200})
            self.assertEqual(retry, {**first, 'options': {**first['options'], 'num_ctx': target}})
        for status, body in [(500, context()), (200, context()), (400, context(16185)),
                             (400, context(32)), (400, {'error': 'out of memory at /private/example'}),
                             (400, {'error': 'service stopped'}), (400, {'error': 'bad context size'}),
                             (400, {'error': 'x' * 1025})]:
            reply, calls = attempt([http(SHOW), http(body, status)])
            self.assertEqual(reply, (503, {}))
            self.assertEqual(len(calls), 2)
        connection.reset_mock()
        connection.return_value.getresponse.side_effect = [http(SHOW), http(context(), 400)]
        with self.assertRaises(ValueError):
            paired.rank(MODEL, KEYS['keys'])
        self.assertEqual(connection.return_value.request.call_count, 2)
        options = json.loads(connection.return_value.request.call_args.args[2])['options']
        self.assertEqual(options, {'temperature': 0, 'num_predict': 32, 'num_ctx': 1024})
        for last in [[http({**SHOW, 'remote_model': 'blocked'})], [http(SHOW), http(context(4096), 400)]]:
            reply, calls = attempt([http(SHOW), http(context(), 400), *last])
            self.assertEqual(reply, (503, {}))
            self.assertEqual(len(calls), 2 + len(last))
        long = QUESTION['evidence'] + '界' * 3000
        reply, calls = attempt([http(SHOW), http(TEXT)], {**QUESTION, 'evidence': long})
        self.assertEqual(reply, (200, REPLY))
        self.assertEqual(calls[-1][1]['options']['num_ctx'], 16384)
        self.assertTrue(calls[-1][1]['messages'][1]['content'].endswith(long))
        reply, calls = attempt([], {**QUESTION, 'evidence': '🌐' * 3200, 'instructions': '🌐' * 1000})
        self.assertEqual((reply, calls), ((503, {}), []))

    @patch.object(paired, 'ollama')
    def test_retry_requires_current_consent(self, api):
        session = paired.Pairing(MODEL, allow_answers=True)
        _, result = session.dispatch(LOCAL, paired.PAIR, '', {'code': session.code})
        auth = 'Bearer ' + result['token']

        def expire(op, data):
            if op == 'show':
                return SHOW
            self.assertEqual(session.dispatch(LOCAL, paired.UNPAIR, auth, {}), (200, {}))
            raise paired.ContextSize(1586)

        api.side_effect = expire
        self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, auth, QUESTION), (401, {}))
        self.assertEqual(api.call_count, 2)

    @patch.object(paired, 'ollama')
    def test_answers_are_optional(self, api):
        session = paired.Pairing(MODEL)
        _, result = session.dispatch(LOCAL, paired.PAIR, '', {'code': session.code})
        self.assertNotIn('answers', result)
        auth = 'Bearer ' + result['token']
        self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, auth, QUESTION), (404, {}))
        session = paired.Pairing(MODEL, allow_answers=True)
        _, result = session.dispatch(LOCAL, paired.PAIR, '', {'code': session.code})
        self.assertIs(result['answers'], True)
        auth = 'Bearer ' + result['token']
        self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, '', QUESTION), (401, {}))
        self.assertEqual(session.dispatch('10.0.0.1', paired.ANSWER, auth, QUESTION), (401, {}))
        for bad in ({'model': 'other'}, {'tools': []}, {'question': 'a' * 161}, {'question': None},
                    {'style': 'custom'}, {'style': []}, {'evidence': 'a' * 3201}, {'evidence': '\n '},
                    {'question': 'file:///clip'}, {'question': '/Users/test/private'}, {'question': 'clip.ts'},
                    {'question': 'https://invalid.example'}, {'evidence': '\0'}, {'question': '\udc00'}):
            self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, auth, {**QUESTION, **bad}), (400, {}))
        api.assert_not_called()
        api.side_effect = [SHOW, TEXT]
        self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, auth, QUESTION), (200, REPLY))
        self.assertEqual(api.call_args_list[0].args, ('show', {'model': MODEL}))
        op, payload = api.call_args.args
        self.assertEqual((op, payload['model'], payload['stream']), ('chat', MODEL, False))
        self.assertNotIn('tools', payload)
        system, user = payload['messages']
        self.assertIn('master control', system['content'])
        self.assertIn(QUESTION['question'], user['content'])
        self.assertIn(QUESTION['evidence'], user['content'])
        self.assertNotIn(result['token'], str(payload))
        api.side_effect = [SHOW, TEXT]
        self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, auth, {**QUESTION, 'question': ''}), (200, REPLY))
        self.assertIn('Summarize the results', api.call_args.args[1]['messages'][1]['content'])

    @patch.object(paired, 'ollama')
    def test_operator_instructions(self, api):
        session = paired.Pairing(MODEL, allow_answers=True)
        _, result = session.dispatch(LOCAL, paired.PAIR, '', {'code': session.code})
        auth = 'Bearer ' + result['token']
        for bad in (None, [], '', '   \n ', 'x'*1001, 'private.MOV', '/Users/test', 'https://example.invalid',
                    '\x00', '\udc00'):
            data = {**QUESTION, 'instructions': bad}
            self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, auth, data), (400, {}))
        api.assert_not_called()
        self.assertTrue(paired.valid_request({**QUESTION, 'instructions': 'x'*1000}))
        api.side_effect = [SHOW, TEXT, SHOW, TEXT]
        for extra in ({}, {'instructions': '  Focus on timing.\nExplain the gaps.  '}):
            self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, auth, {**QUESTION, **extra}), (200, REPLY))
        original, custom = [call.args[1]['messages'] for call in api.call_args_list[1::2]]
        self.assertEqual(original[0], custom[0])
        self.assertEqual(custom[1]['content'], original[1]['content'].replace(
            '\nMeasured evidence:', '\nOperator instructions:\nFocus on timing.\nExplain the gaps.\nMeasured evidence:'))
        api.side_effect = [SHOW, {'done': True, 'message': {'content': '{"answer":"Measured 95%."}'}}]
        data = {**QUESTION, 'instructions': 'Report 95%.'}
        self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, auth, data), (503, {}))

    @patch.object(paired, 'ollama')
    def test_bad_answer_or_remote_model(self, api):
        api.return_value = {**SHOW, 'remote_host': 'remote.invalid'}
        with self.assertRaises(ValueError):
            paired.answer(MODEL, **QUESTION)
        api.assert_called_once_with('show', {'model': MODEL})
        for text in ('', 'x' * 1201, '81%', '80 packets', '<p>Hi</p>', 'https://invalid.example', 'clip.mov'):
            api.side_effect = [SHOW, {'done': True, 'message': {'content': json.dumps({'answer': text})}}]
            with self.assertRaises(ValueError):
                paired.answer(MODEL, **QUESTION)
        for response in (CHAT, {**TEXT, 'done_reason': 'length'}, {**TEXT, 'done': False},
                         {'done': True, 'message': {**TEXT['message'], 'tool_calls': [{'name': 'write'}]}}):
            api.side_effect = [SHOW, response]
            with self.assertRaises(ValueError):
                paired.answer(MODEL, **QUESTION)

    def test_answers_and_rankings_share_limits(self):
        now = 0
        session = paired.Pairing(MODEL, lambda: now, allow_answers=True)
        _, result = session.dispatch(LOCAL, paired.PAIR, '', {'code': session.code})
        auth = 'Bearer ' + result['token']
        with patch.object(paired, 'rank', return_value=1):
            for _ in range(10):
                self.assertEqual(session.dispatch(LOCAL, paired.RANK, auth, KEYS), (200, {'index': 1}))
        self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, auth, QUESTION), (429, {}))
        now += 60

        def revoke(*args, **kwargs):
            self.assertEqual(session.dispatch(LOCAL, paired.RANK, auth, KEYS), (429, {}))
            self.assertEqual(session.dispatch(LOCAL, paired.UNPAIR, auth, {}), (200, {}))
            return REPLY['answer']

        with patch.object(paired, 'answer', side_effect=revoke) as generated:
            self.assertEqual(session.dispatch(LOCAL, paired.ANSWER, auth, QUESTION), (401, {}))
            generated.assert_called_once()

    def test_model_and_bind(self):
        for addr in ('0.0.0.0', '::', 'public.example', '203.0.113.1', '169.254.0.1'):
            with self.assertRaises(ValueError):
                paired.private_ip(addr)
        self.assertEqual(paired.private_ip('192.168.5.10'), '192.168.5.10')
        for name in ('other:cloud', 'http://example.com', '../../name', 'name test', 'test:one:two'):
            with self.assertRaises(ValueError):
                paired.model_name(name)
        for info in ({**SHOW, 'remote_host': 'https://remote.invalid'}, {**SHOW, 'remote_model': 'elsewhere'},
                     {**SHOW, 'details': {'format': 'other'}}, {**SHOW, 'capabilities': ['embedding']}):
            with patch.object(paired, 'ollama', return_value=info) as api:
                with self.assertRaises(ValueError):
                    paired.rank(MODEL, KEYS['keys'])
                api.assert_called_once_with('show', {'model': MODEL})
        for answer in ('{"index":true}', '{"index":0.0}', '{"index":2}', '{"index":-1}',
                       '{"index":0,"extra":1}', '{"index":0,"index":1}', 'unknown'):
            with patch.object(paired, 'ollama', side_effect=[SHOW, {'done': True, 'message': {'content': answer}}]):
                with self.assertRaises(ValueError):
                    paired.rank(MODEL, KEYS['keys'])

    @patch.object(paired, 'rank', return_value=0)
    def test_lifetime_and_limits(self, rank):
        now = 0
        session = paired.Pairing(MODEL, lambda: now)
        code = {'code': session.code}
        now = 300
        self.assertEqual(session.dispatch(LOCAL, paired.PAIR, '', code)[0], 410)
        session = paired.Pairing(MODEL, lambda: now)
        bad = {'code': f'{(int(session.code) + 1) % 100000000:08}'}
        for _ in range(5):
            self.assertNotEqual(session.dispatch(LOCAL, paired.PAIR, '', bad)[0], 200)
        self.assertEqual(session.dispatch(LOCAL, paired.PAIR, '', {'code': session.code})[0], 429)
        session = paired.Pairing(MODEL, lambda: now)
        session.code = '00000001'
        _, result = session.dispatch(LOCAL, paired.PAIR, '', {'code': session.code})
        auth = 'Bearer ' + result['token']
        self.assertEqual(session.dispatch('10.0.0.1', paired.RANK, auth, KEYS)[0], 401)
        for _ in range(10):
            self.assertEqual(session.dispatch(LOCAL, paired.RANK, auth, KEYS), (200, {'index': 0}))
        self.assertEqual(session.dispatch(LOCAL, paired.RANK, auth, KEYS)[0], 429)
        now += 60
        self.assertEqual(session.dispatch(LOCAL, paired.RANK, auth, KEYS)[0], 200)
        now += 1740
        self.assertEqual(session.dispatch(LOCAL, paired.RANK, auth, KEYS)[0], 401)
        self.assertEqual(rank.call_count, 11)

    def test_disconnect_during_rank(self):
        session = paired.Pairing(MODEL)
        _, result = session.dispatch(LOCAL, paired.PAIR, '', {'code': session.code})
        auth = 'Bearer ' + result['token']
        entered, resume = threading.Event(), threading.Event()

        def pending(model, keys):
            entered.set()
            resume.wait(4)
            return 1

        response = []
        with patch.object(paired, 'rank', side_effect=pending):
            worker = threading.Thread(target=lambda: response.append(session.dispatch(LOCAL, paired.RANK, auth, KEYS)))
            worker.start()
            try:
                self.assertTrue(entered.wait(3))
                self.assertEqual(session.dispatch(LOCAL, paired.RANK, auth, KEYS)[0], 429)
                self.assertEqual(session.dispatch(LOCAL, paired.UNPAIR, auth, {}), (200, {}))
            finally:
                resume.set()
                worker.join(4)
            self.assertEqual(response, [(401, {})])

    @patch.object(paired, 'ollama')
    def test_small_model_leaves_measurements_intact(self, api):
        small = 'qwen2.5:0.5b'
        rate = 'B’s average file bitrate is 50.0% lower than A’s.'
        mux = 'MPEG-TS A · 137 packets, 0 mux errors.'
        tail = 'TS A · 37 trailing bytes.'
        check = 'Inspect the final packet boundary.'

        def reply(value):
            return {'done': True, 'message': {'content': json.dumps({'answer': value})}}

        api.side_effect = [SHOW, reply(check), SHOW, reply(check)]
        for evidence, lead in ((rate, rate), (mux + '\n' + tail, mux + ' ' + tail)):
            self.assertEqual(paired.answer(small, '', evidence, 'plain'), lead + ' ' + check)
            self.assertFalse(paired.figures(api.call_args.args[1]['messages'][1]['content']))
        for wrong in ('A is lower than B.', 'The rate is 50.0%.', '<b>Check.</b>'):
            api.side_effect = [SHOW, reply(wrong)]
            with self.assertRaises(ValueError):
                paired.answer(small, '', rate, 'plain')

    def test_labs_opt_in(self):
        with tempfile.TemporaryDirectory() as tmp:
            cert, key = certificate(Path(tmp))
            server = paired.PrivateServer(LOCAL, 0, cert, key, MODEL)
            self.addCleanup(server.server_close)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.shutdown)
            context = ssl.create_default_context(cafile=str(cert))

        def call(method, path, status, body=None, *, cors=False, **extra):
            headers = {'Origin': 'https://ensomnia.net', 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors'}
            allowed = 'Content-Type' if path == paired.PAIR else 'Authorization, Content-Type'
            if method == 'OPTIONS':
                headers.update({'Access-Control-Request-Method': 'POST',
                                'Access-Control-Request-Headers': allowed.lower()})
            if body is not None:
                headers['Content-Type'] = 'application/json'
            conn = HTTPSConnection(LOCAL, server.server_port, timeout=5, context=context)
            try:
                conn.request(method, path, json.dumps(body) if body is not None else None, {**headers, **extra})
                reply = conn.getresponse()
                self.assertEqual(reply.status, status)
                self.assertEqual(reply.getheader('Access-Control-Allow-Origin'), headers['Origin'] if cors else None)
                self.assertIsNone(reply.getheader('Access-Control-Allow-Credentials'))
                self.assertIsNone(reply.getheader('Access-Control-Allow-Private-Network'))
                if cors and method == 'OPTIONS':
                    self.assertEqual(reply.getheader('Access-Control-Allow-Methods'), 'POST')
                    self.assertEqual(reply.getheader('Access-Control-Allow-Headers'), allowed)
                raw = reply.read()
                return json.loads(raw) if raw else None
            finally:
                conn.close()

        data = {'code': server.pairing.code}
        call('OPTIONS', paired.PAIR, 403)
        call('POST', paired.PAIR, 403, data)
        server.allow_labs = True
        call('OPTIONS', paired.ANSWER, 403)
        call('POST', paired.ANSWER, 404, QUESTION)
        call('GET', '/videobench/', 403)
        call('GET', paired.PAIR, 403)
        for path in ('/_ai/review', '/videobench/', paired.PAIR + '?q=1'):
            call('OPTIONS', path, 403)
            call('POST', path, 404, data)
        for invalid in ({'Origin': 'https://ensomnia.net.invalid'}, {'Origin': 'http://ensomnia.net'},
                        {'Origin': 'null'}, {'Host': 'localhost'}, {'Cookie': 'test=1'}, {'Sec-Fetch-Mode': 'no-cors'}):
            call('OPTIONS', paired.PAIR, 403, **invalid)
            call('POST', paired.PAIR, 403, data, **invalid)
        call('OPTIONS', paired.PAIR, 403, **{'Access-Control-Request-Headers': 'content-type,x-other'})
        call('OPTIONS', paired.PAIR, 403, **{'Access-Control-Request-Method': 'GET'})
        server.pairing = paired.Pairing(MODEL, allow_answers=True)
        for path in (paired.PAIR, paired.RANK, paired.ANSWER, paired.UNPAIR):
            call('OPTIONS', path, 200, cors=True)
        data = {'code': server.pairing.code}
        result = call('POST', paired.PAIR, 200, data, cors=True)
        call('POST', paired.PAIR, 410, data, cors=True)
        call('POST', paired.ANSWER, 401, QUESTION, cors=True)
        auth = {'Authorization': 'Bearer ' + result['token']}
        with patch.object(paired, 'ollama', side_effect=[SHOW, CHAT, SHOW, TEXT]):
            self.assertEqual(call('POST', paired.RANK, 200, KEYS, cors=True, **auth), {'index': 1})
            self.assertEqual(call('POST', paired.ANSWER, 200, QUESTION, cors=True, **auth), REPLY)
        call('POST', paired.UNPAIR, 200, {}, cors=True, **auth)
        call('POST', paired.ANSWER, 401, QUESTION, cors=True, **auth)

    def test_loopback(self):
        with tempfile.TemporaryDirectory() as tmp:
            cert, key = certificate(Path(tmp))
            server = paired.PrivateServer(LOCAL, 0, cert, key, MODEL)
            self.addCleanup(server.server_close)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            self.addCleanup(server.shutdown)
            context = ssl.create_default_context(cafile=str(cert))
        origin = 'https://' + server.host

        def call(path, expected, data=None, token=None, **headers):
            conn = HTTPSConnection(LOCAL, server.server_port, timeout=5, context=context)
            try:
                headers = {'Content-Type': 'application/json', 'Origin': origin, **headers}
                if token:
                    headers['Authorization'] = 'Bearer ' + token
                body = data if isinstance(data, bytes) else json.dumps(data).encode() if data is not None else None
                conn.request('POST' if body is not None else 'GET', path, body, headers)
                reply = conn.getresponse()
                self.assertEqual(reply.status, expected)
                self.assertIsNone(reply.getheader('Access-Control-Allow-Origin'))
                self.assertEqual(reply.getheader('Cache-Control'), 'no-store')
                raw = reply.read()
                return json.loads(raw) if body and raw else raw
            finally:
                conn.close()

        marker = b'<meta name="videobench-pairing" content="same-origin">'
        self.assertNotIn(marker, paired.static_site()['/videobench/'][1])
        for path in ('/videobench/', '/videobench/index.html'):
            page = call(path, 200)
            self.assertEqual(page.count(marker), 1)
            self.assertIn(b"connect-src 'self'", page)
            self.assertIn(b'videobench-queue" content="static"', page)
            self.assertFalse(server.pairing.code.encode() in page)
        call('/videobench/', 403, Host='other.invalid')
        code = {'code': server.pairing.code}
        call(paired.PAIR, 403, code, Origin='https://other.invalid')
        call(paired.PAIR, 400, code, **{'Content-Type': 'text/plain'})
        call(paired.PAIR + '?q=1', 404, code)
        call(paired.RANK, 401, KEYS)
        result = call(paired.PAIR, 200, code)
        self.assertEqual(result['model'], MODEL)
        token = result['token']
        call(paired.ANSWER, 404, QUESTION, token)
        self.assertEqual(len(token), 43)
        call(paired.PAIR, 410, code)
        with patch.object(paired, 'ollama', side_effect=[SHOW, CHAT]) as api:
            for body in ({**KEYS, 'model': 'other'}, {'keys': ['tail']}, {'keys': ['tail', 'text']},
                         {'keys': ['tail'] * 8}, {'keys': [[], 'tail']}, {'prompt': 'text'},
                         b'{"keys":[],"keys":["muxClear","tail"]}', b' ' * 513):
                call(paired.RANK, 400, body, token)
            api.assert_not_called()
            self.assertEqual(call(paired.RANK, 200, KEYS, token), {'index': 1})
            self.assertEqual(api.call_count, 2)
            op, payload = api.call_args.args
            self.assertEqual((op, payload['model'], payload['stream']), ('chat', MODEL, False))
            self.assertIn('Incomplete final packet', payload['messages'][0]['content'])
            self.assertEqual(payload['format']['properties']['index']['enum'], [0, 1])
            api.side_effect = OSError('backend unavailable')
            self.assertEqual(call(paired.RANK, 503, KEYS, token), {})
        self.assertEqual(call(paired.UNPAIR, 200, {}, token), {})
        call(paired.RANK, 401, KEYS, token)

        # New invitation with answer sharing enabled. Never contact a live model.
        server.pairing = paired.Pairing(MODEL, allow_answers=True)
        result = call(paired.PAIR, 200, {'code': server.pairing.code})
        self.assertIs(result['answers'], True)
        token = result['token']
        call(paired.ANSWER, 403, QUESTION, token, Origin='https://other.invalid')
        call(paired.ANSWER, 401, QUESTION)
        call(paired.ANSWER, 400, b' ' * 16385, token)
        call(paired.ANSWER, 400, b'{"question":"","question":""}', token)
        with patch.object(paired, 'ollama', side_effect=[SHOW, TEXT]):
            data = {**QUESTION, 'evidence': QUESTION['evidence'].ljust(3200)}
            self.assertEqual(call(paired.ANSWER, 200, data, token), REPLY)
        call(paired.UNPAIR, 200, {}, token)
        call(paired.ANSWER, 401, QUESTION, token)


if __name__ == '__main__':
    unittest.main()
