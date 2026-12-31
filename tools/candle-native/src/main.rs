// SPDX-License-Identifier: LGPL-2.1-or-later
//! One offline question per process. Media operations stay with the caller.
use anyhow::{anyhow, ensure, Context, Result};
use candle_core::{quantized::gguf_file, Device, Tensor};
use candle_transformers::models::quantized_qwen2::ModelWeights;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    env,
    fs::File,
    io::{self, BufRead, Read, Write},
    path::PathBuf,
    sync::mpsc,
    thread,
};
use tokenizers::Tokenizer;

mod report;

#[derive(Deserialize)]
#[serde(untagged)]
enum Input {
    Transport(Request),
    Report(report::Report),
}

struct Prepared {
    text: String,
    measurements: Option<Measurements>,
    lookup: Option<report::Reading>,
    check_packets: Option<report::PacketScan>,
}

fn prepare(line: &str) -> Result<Prepared> {
    match serde_json::from_str(line).map_err(|_| anyhow!("Invalid request"))? {
        Input::Transport(request) => Ok(Prepared {
            text: prompt(&request)?,
            measurements: Some(request.measurements),
            lookup: None,
            check_packets: None,
        }),
        Input::Report(request) => request.prepare(),
    }
}

fn event(mut fields: serde_json::Value, measurements: Option<Measurements>) -> serde_json::Value {
    if let Some(scan) = measurements {
        fields["measurements"] = json!(scan);
    }
    fields
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Measurements {
    packets: u64,
    continuity_errors: u64,
    transport_errors: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    question: String,
    measurements: Measurements,
}

fn prompt(input: &Request) -> Result<String> {
    let question = input.question.trim();
    ensure!(
        !question.is_empty() && question.len() <= 1024 && !question.contains("<|"),
        "Invalid question"
    );
    let facts = serde_json::to_string(&input.measurements)?;
    Ok(format!("<|im_start|>system\nYou help an operator inspect MPEG transport streams. Use the supplied scan as facts. Give one specific offline diagnostic check in plain English, such as comparing packet continuity counters for the same PID near flagged packets. Never invent results or infer a network cause. Do not output commands.<|im_end|>\n<|im_start|>user\nScan: {facts}\n{question}<|im_end|>\n<|im_start|>assistant\n"))
}

fn infer(
    model: PathBuf,
    tokenizer: PathBuf,
    text: String,
    tx: &mpsc::Sender<Outcome>,
) -> Result<String> {
    let mut tok = Tokenizer::from_file(tokenizer)
        .map_err(|_| anyhow!("Could not load the local tokenizer"))?;
    tok.with_padding(None);
    tok.with_truncation(None)
        .map_err(|_| anyhow!("Could not disable tokenizer truncation"))?;
    let eos = tok
        .token_to_id("<|im_end|>")
        .context("Missing Qwen end token")?;
    let tokens = tok
        .encode(text, false)
        .map_err(|_| anyhow!("Could not encode the prompt"))?;
    let cpu = Device::Cpu;
    let mut f = File::open(model).context("Cannot open the local model")?;
    let weights = gguf_file::Content::read(&mut f)?;
    if let Some(id) = weights.metadata.get("tokenizer.ggml.eos_token_id") {
        ensure!(id.to_u32()? == eos, "Tokenizer and model end tokens differ");
    }
    let mut model = ModelWeights::from_gguf(weights, &mut f, &cpu)?;
    let mut input = Tensor::new(tokens.get_ids(), &cpu)?.unsqueeze(0)?;
    let mut output = Vec::new();
    let mut offset = 0;
    for _ in 0..96 {
        let logits = model.forward(&input, offset)?;
        let token = logits.argmax(1)?.squeeze(0)?.to_scalar::<u32>()?;
        if token == eos || Some(token) == tok.token_to_id("<|endoftext|>") {
            break;
        }
        if output.is_empty() {
            // A first generated token distinguishes inference from file loading.
            tx.send(Outcome::Decoding)?;
        }
        output.push(token);
        offset += input.dim(1)?;
        input = Tensor::new(&[token], &cpu)?.unsqueeze(0)?;
    }
    let answer = tok
        .decode(&output, true)
        .map_err(|_| anyhow!("Could not decode the answer"))?;
    ensure!(!answer.trim().is_empty(), "Empty answer");
    Ok(answer.trim().to_owned())
}

enum Outcome {
    Decoding,
    Answer(Result<String>),
    Cancel(String),
}

fn main() -> Result<()> {
    // Leave capacity for media work even before a cancellation event arrives.
    env::set_var("CANDLE_NUM_THREADS", "3");
    env::set_var("RAYON_NUM_THREADS", "3");
    env::set_var("TOKENIZERS_PARALLELISM", "false");
    let args: Vec<_> = env::args_os().skip(1).collect();
    ensure!(
        args.len() == 4 && args[0] == "--model" && args[2] == "--tokenizer",
        "Usage: videobench-candle --model MODEL.gguf --tokenizer tokenizer.json"
    );
    let model = PathBuf::from(&args[1]);
    let tokenizer = PathBuf::from(&args[3]);
    ensure!(
        model.is_file() && tokenizer.is_file(),
        "Select a local model and tokenizer"
    );
    let mut line = String::new();
    io::stdin().lock().take(8193).read_line(&mut line)?;
    ensure!(line.len() <= 8192, "Request too large");
    let Prepared {
        text,
        measurements,
        lookup,
        check_packets,
    } = prepare(&line)?;
    let (tx, rx) = mpsc::channel();
    let events = tx.clone();
    // The host can preempt model loading or a long forward pass by ending this
    // single-use process. Only this main thread emits model output.
    thread::spawn(move || {
        for line in io::stdin()
            .lock()
            .take(4096)
            .lines()
            .map_while(|line| line.ok())
        {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) {
                if let Some(reason @ ("encoding" | "capture" | "cancel")) = v["event"].as_str() {
                    let _ = events.send(Outcome::Cancel(reason.to_owned()));
                    break;
                }
            }
        }
    });
    println!("{}", event(json!({"status":"started"}), measurements));
    io::stdout().flush()?;
    thread::spawn(move || {
        // A panicking worker must not leave the host waiting on an open stdin.
        let answer = std::panic::catch_unwind(|| infer(model, tokenizer, text, &tx))
            .unwrap_or_else(|_| Err(anyhow!("Local inference failed")));
        let _ = tx.send(Outcome::Answer(answer));
    });
    loop {
        let result = match rx.recv()? {
            Outcome::Decoding => {
                println!("{}", event(json!({"status":"decoding"}), measurements));
                io::stdout().flush()?;
                continue;
            }
            Outcome::Cancel(reason) => {
                event(json!({"status":"cancelled","reason":reason}), measurements)
            }
            Outcome::Answer(result) => {
                let suggestion = result.map_err(|_| anyhow!("Local inference failed"))?;
                let suggestion = match check_packets {
                    Some(scan) => scan.confirm_summary(suggestion)?,
                    None => suggestion,
                };
                let suggestion = match lookup {
                    Some(reading) => reading.confirm(&suggestion)?,
                    None => suggestion,
                };
                ensure!(
                    measurements.is_some() || report::plain_answer(&suggestion),
                    "Invalid local answer"
                );
                event(
                    json!({"status":"complete","suggestion":suggestion}),
                    measurements,
                )
            }
        };
        println!("{result}");
        return Ok(());
    }
}
