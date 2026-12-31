# LLM AI 🧠 · Review a report with a private computer

Use a nearby computer's installed Ollama model from a phone. By default the model can pick a finding to read first. You can also opt in to written answers and summaries. If you prefer all processing on the phone, choose **Install model** in the ordinary [web player](https://ensomnia.net/lab/videobench/#gsi). That small model searches existing notes. For written answers in the same web tab, follow the steps below.

## Use the public player with your own Ollama

1. Start the helper on your computer as described below. Add both `--allow-labs --allow-answers` to the command. Leave Ollama listening on loopback.
2. In [VideoBench](https://ensomnia.net/lab/videobench/), open **LLM AI 🧠 → Models → Writing models → Pair a Mac or PC**. Paste the private HTTPS address printed by the helper. Enter the eight-digit code, choose **Pair with Ollama** and allow local network access if the browser asks.
3. Pairing starts in **Find notes** mode. Check the model shown and tap **Use written answers** if you want to share measurements, your question, style and instructions when you send a request. Choose **Done**. In **LLM AI 🧠**, select **Summarize** or ask a question and tap **Send**. Written replies use the model shown in the picker. You can disconnect in Models.

This requires a trusted TLS certificate. Never proceed past a certificate warning. If local network access from the public page is blocked, open the private player link printed by the helper in a new tab. Load the clips again there. Your original tab and results stay separate.

## Start a private session

Use a trusted private network. This development helper serves the player to other devices on that network. Keep it off the public internet. Do not forward its port, place it behind a proxy, open Ollama to the network or override certificate warnings.

1. On the computer, use an existing trusted Ollama service on `127.0.0.1:11434` with a local GGUF text model installed. For example, the [optional container helper](start-local-model.sh) uses `qwen2.5:0.5b`. Keep cloud inference disabled. The pairing helper never installs or pulls models.
2. Choose the computer's private IPv4 address. Supply a TLS certificate that the phone already trusts, covering that IP in its subject alternative names. Keep the private key outside the checkout and web directory. If you don't have a trusted certificate, the phone's on-device option works independently.
3. Start the server in a private terminal from the repository root using Python 3.10 or newer. Replace the example address, model and certificate paths with your own.

```sh
python3 -IB tools/paired-notes.py \
  --bind 192.168.1.25 --port 8443 --model qwen2.5:0.5b \
  --cert /private/path/chain.pem --key /private/path/key.pem
```

4. Open the printed HTTPS address on the phone. In **Writing models**, enter the eight-digit code from the terminal and tap **Pair with Ollama**. Tap **Done**.
5. Run the analysis. Open **LLM AI 🧠 → Find notes**. The model can choose a first check when at least two supported findings are available. Review the evidence before drawing conclusions. A failed request leaves the measurements in their original order.
6. Choose **Disconnect** in model settings to revoke access. Stop the server with Control-C when finished. Restart it for a new code if you reload, change networks, close the tab or need a different device.

## Ask a question or get a written summary

1. Add `--allow-answers` to the server command above before you pair. This enables a separate option for sharing measurements. Leave the flag off to keep category ranking only.
2. After pairing, open **LLM AI 🧠** and look for **Write with** and your paired model. Choose Plain English, Scientific, Literary, Playful or Broadcast briefing. Pairing alone sends no report.
3. Tap **Summarize** with an empty question, or enter a question such as “How much bitrate did I save and what should I check?” and tap **Send** or press Enter. Each request shares the current measured evidence, style, optional instructions and question with the paired computer and its local Ollama model. Do not type private information, file paths or credentials. Video, audio, filenames and previous exchanges are excluded by the player.
4. Compare the answer with the measured report. The helper rejects new figures, but a model can still misinterpret a measurement or confuse the decks. A written answer never changes the score.

## What crosses the network

* The private server supplies the same shared player and bundled software to browsers on the network. Static assets are readable before pairing. There is no upload endpoint. Selecting a media URL still contacts the chosen source.
* Pairing sends the code in an HTTPS JSON request. One browser can redeem it within five minutes and five attempts. A per-session bearer token stays in that tab's memory. The server additionally checks the client's IP address. The session ends after 30 minutes, on disconnect or when the server stops. The helper discards any model result that finishes after revocation.
* **Find notes** sends two to seven category names, such as `tail` and `muxClear`. The server translates those names to fixed descriptions. This mode sends no user prompt, media, file name, measured values or report text to Ollama.
* The optional answer endpoint accepts a question of up to 160 characters, up to 3,200 characters of evidence, a preset style and optional instructions of up to 1,000 characters. The helper treats instructions as user guidance. Only the evidence supplies measurements. The response can contain up to 1,200 characters. The helper saves no conversation or report. Use only a computer and Ollama installation you trust with these details.
* The server checks the selected local model at startup and before every request. It rejects remote tags. The phone cannot select another backend or download a model. Rankings and answers share a single slot and a limit of ten starts per minute.
* The helper accepts a single RFC 1918 IPv4 bind address or `127.0.0.1` for local tests. Only clients with private addresses or loopback can connect. It requires a matching Host, origin and a TLS connection. The player uses its own browser comparison lock. There is no proxy, discovery service, CORS permission or request logging.

## Check the behavior

Run the following from the repository root. The tests use a disposable loopback certificate, a mocked Ollama backend and synthetic observations. They do not contact an existing model service. The first requires OpenSSL. The browser check also requires Node, Playwright and its installed WebKit runtime.

```sh
python3 -IB tests/paired/test_paired.py -v
python3 -IB tests/paired/browser.py
```
