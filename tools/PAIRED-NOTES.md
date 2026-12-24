# Use a private computer to rank GSI 🇺🇸 report findings

Use this option to let a phone ask a nearby computer which measured finding to read first. If you prefer all processing on the phone, choose **Install model** in the ordinary [web player](https://ensomnia.net/lab/videobench/#gsi). The public player never looks for this service.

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

4. Open the printed HTTPS address on the phone. Under **More models**, enter the eight-digit code from the terminal and tap **Pair with Ollama**. Tap **Done**.
5. Run the analysis. Open **Report → GSI 🇺🇸 → Explain results**. The model can choose a first check when at least two supported findings are available. Review the evidence before drawing conclusions. A failed request leaves the measurements in their original order.
6. Choose **Disconnect** in model settings to revoke access. Stop the server with Control-C when finished. Restart it for a new code if you reload, change networks, close the tab or need a different device.

## What crosses the network

* The private server supplies the same shared player and bundled software to browsers on the network. Static assets are readable before pairing. There is no upload endpoint. Selecting a media URL still contacts the chosen source.
* Pairing sends the code in a same-origin JSON request. One browser can redeem it within five minutes and five attempts. A per-session bearer token stays in that tab's memory. The server additionally checks the client's IP address. The session ends after 30 minutes, on disconnect or when the server stops. Finishing a running model call after revocation cannot return a ranking.
* **Explain results** sends two to seven category names, such as `tail` and `muxClear`. The server translates those names to fixed descriptions. It sends no user prompt, media, file name, measured values or report text to Ollama. A trusted local Ollama installation is required. The server checks model metadata at startup and before ranking, rejects remote tags and returns only a validated choice. One ranking can run at once, with a maximum of ten starts per minute.
* The helper accepts a single RFC 1918 IPv4 bind address or `127.0.0.1` for local tests. Only clients with private addresses or loopback can connect. It requires a matching Host, origin and a TLS connection. The player uses its own browser comparison lock. There is no proxy, discovery service, CORS permission or request logging.

## Check the behavior

Run the following from the repository root. The tests use a disposable loopback certificate, a mocked Ollama backend and synthetic observations. They do not contact an existing model service. The first requires OpenSSL. The browser check also requires Node, Playwright and its installed WebKit runtime.

```sh
python3 -IB tests/paired/test_paired.py -v
python3 -IB tests/paired/browser.py
```
