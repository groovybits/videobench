# SPDX-License-Identifier: LGPL-2.1-or-later
"""Run an isolated phone-sized WebKit test with a real HTTPS loopback server."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile
import threading
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_paired import paired, certificate, LOCAL, MODEL, SHOW, CHAT


def run(answers, hosted=False, engine="webkit"):
    with tempfile.TemporaryDirectory() as tmp:
        cert, key = certificate(Path(tmp))
        with paired.PrivateServer(LOCAL, 0, cert, key, MODEL, allow_answers=answers, allow_labs=hosted) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                # The code goes directly to the child through a pipe, never the command line.
                test = {'base': 'https://' + server.host, 'code': server.pairing.code, 'answers': answers, 'hosted': hosted, 'engine': engine}
                text = {'done': True, 'message': {'content': json.dumps({
                    'answer': 'Inspect the 37 trailing bytes after the 137 packets.'})}}
                replies = [SHOW, text, SHOW, text] if answers else [SHOW, CHAT]
                if hosted and answers:
                    replies.extend([SHOW, OSError('simulated inference failure'), SHOW, {'done': True, 'message': {'content': json.dumps({
                        'answer': 'Inspect the program map.'})}}])
                with patch.object(paired, 'ollama', side_effect=replies) as api:
                    subprocess.run(['node', Path(__file__).with_suffix('.cjs')], input=json.dumps(test),
                                   text=True, check=True, timeout=65)
                    assert [c.args[0] for c in api.call_args_list] == ['show', 'chat'] * (len(replies) // 2)
                    if answers:
                        for call, style, question in zip(api.call_args_list[1::2], ('broadcast', 'scientific'),
                                                         ('What needs checking?', 'Summarize the results.')):
                            payload = call.args[1]
                            assert payload['model'] == MODEL
                            system, user = payload['messages']
                            assert paired.STYLES[style] in system['content']
                            assert question in user['content'] and '137 packets' in user['content']
                            assert 'private.ts' not in user['content']
                        if hosted:
                            prompt = api.call_args_list[-1].args[1]['messages'][-1]['content']
                            assert '2 continuity errors · 3 transport error indicators · 297 packets scanned.' in prompt
                            assert '137 packets' not in prompt and 'private.ts' not in prompt
                    assert server.pairing.token is None
            finally:
                server.shutdown()


if __name__ == '__main__':
    run(False)
    run(True)
    run(True, hosted=True)
    run(True, hosted=True, engine='chromium')
