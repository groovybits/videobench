// SPDX-License-Identifier: LGPL-2.1-or-later
// Offline shape hints. Only one bounded numeric record reaches the classifier.
use candle_core::{Device, Tensor};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Read;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Evidence {
    packets: u64,
    errors: Vec<u64>,
}

fn read_record(input: impl Read) -> Result<Evidence, &'static str> {
    let mut bytes = Vec::new();
    input
        .take(2049)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read input")?;
    if bytes.len() > 2048 || bytes.iter().copied().find(|c| !c.is_ascii_whitespace()) != Some(b'{')
    {
        return Err("Expected one compact JSON object of up to 2048 bytes");
    }
    let row: Evidence =
        serde_json::from_slice(&bytes).map_err(|_| "Expected only packets and errors")?;
    if !(960..=256 * 1024 * 1024 / 188).contains(&row.packets)
        || row.errors.len() != 96
        || row.errors.iter().any(|&n| n > row.packets)
    {
        return Err("Expected 960 to 1427848 complete packets and 96 bounded error counts");
    }
    Ok(row)
}

impl Evidence {
    // Equal packet-count windows, independent of bitrate and wall clock.
    fn features(&self, total: u64) -> [f32; 5] {
        let e = &self.errors;
        let active = e.iter().filter(|&&n| n > 0).count();
        let first = e.iter().position(|&n| n > 0).unwrap();
        let last = e.iter().rposition(|&n| n > 0).unwrap();
        let peak = e.windows(4).map(|w| w.iter().sum::<u64>()).max().unwrap();
        [
            (((total + 1) as f64).log2() / 8.).min(1.) as f32,
            active as f32 / 96.,
            (last - first) as f32 / 95.,
            (*e.iter().max().unwrap() as f64 / total as f64) as f32,
            (peak as f64 / total as f64) as f32,
        ]
    }

    fn analyze(&self, backend: &str) -> candle_core::Result<Value> {
        let total: u64 = self.errors.iter().sum();
        if total < 4 {
            let label = if total == 0 { "clear" } else { "insufficient" };
            return Ok(json!({"label":label,"backend":"observed","total":total}));
        }
        let x = self.features(total);
        let model: Model = serde_json::from_str(include_str!("../model.json")).unwrap();
        let (used, z) = model.run(&x, backend)?;
        let mut p = z;
        let best = (0..3).max_by(|&a, &b| z[a].total_cmp(&z[b])).unwrap();
        let denom: f32 = z.iter().map(|v| (v - z[best]).exp()).sum();
        for (q, v) in p.iter_mut().zip(z) {
            *q = (v - z[best]).exp() / denom;
        }
        let label = if p[best] >= model.threshold {
            &model.labels[best]
        } else {
            "uncertain"
        };
        Ok(json!({"label":label, "backend":used,"total":total,"logits":z,"probabilities":p}))
    }
}

#[derive(Deserialize)]
struct Model {
    labels: [String; 3],
    threshold: f32,
    w1: Vec<f32>,
    b1: Vec<f32>,
    w2: Vec<f32>,
    b2: Vec<f32>,
}

impl Model {
    fn infer(&self, x: &[f32; 5], device: Device) -> candle_core::Result<(&'static str, [f32; 3])> {
        let tensor = |v: &[f32], r, c| Tensor::from_slice(v, (r, c), &device);
        let hidden = tensor(x, 1, 5)?
            .matmul(&tensor(&self.w1, 5, 8)?)?
            .broadcast_add(&tensor(&self.b1, 1, 8)?)?
            .relu()?;
        let z = hidden
            .matmul(&tensor(&self.w2, 8, 3)?)?
            .broadcast_add(&tensor(&self.b2, 1, 3)?)?;
        device.synchronize()?;
        let z = z.flatten_all()?.to_vec1::<f32>()?;
        if !z.iter().all(|n| n.is_finite()) {
            candle_core::bail!("Non-finite output");
        }
        let backend = if device.is_metal() {
            "metal"
        } else if device.is_cuda() {
            "cuda"
        } else {
            "cpu"
        };
        Ok((backend, [z[0], z[1], z[2]]))
    }

    fn run(&self, x: &[f32; 5], backend: &str) -> candle_core::Result<(&'static str, [f32; 3])> {
        #[cfg(feature = "metal")]
        if matches!(backend, "auto" | "metal") {
            // Candle 0.11.1 indexes the device list without checking its length.
            if !candle_metal_kernels::metal::Device::all().is_empty() {
                let r = Device::new_metal(0).and_then(|d| self.infer(x, d));
                if r.is_ok() || backend == "metal" {
                    return r;
                }
            }
        }
        #[cfg(feature = "cuda")]
        if matches!(backend, "auto" | "cuda") {
            let r = Device::new_cuda(0).and_then(|d| self.infer(x, d));
            if r.is_ok() || backend == "cuda" {
                return r;
            }
        }
        if !matches!(backend, "auto" | "cpu") {
            candle_core::bail!("Requested backend unavailable");
        }
        self.infer(x, Device::Cpu)
    }
}

fn main() -> Result<(), &'static str> {
    let mut args = std::env::args().skip(1);
    let backend = args.next().unwrap_or_else(|| "auto".to_owned());
    if args.next().is_some() || !matches!(backend.as_str(), "auto" | "cpu" | "metal" | "cuda") {
        return Err("Usage: transport-ai [auto|cpu|metal|cuda] < metrics.json");
    }
    let result = read_record(std::io::stdin().lock())?
        .analyze(&backend)
        .map_err(|_| "Inference failed or requested backend unavailable")?;
    println!("{result}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_controls() {
        let cases: Vec<Value> = serde_json::from_str(include_str!("../fixtures.json")).unwrap();
        for case in cases {
            let raw = json!({"packets":case["packets"],"errors":case["errors"]}).to_string();
            let result = read_record(raw.as_bytes()).unwrap().analyze("cpu").unwrap();
            assert_eq!(result["label"], case["label"]);
            for (field, tol) in [("logits", 1e-4), ("probabilities", 1e-5)] {
                for k in 0..3 {
                    assert!(
                        (result[field][k].as_f64().unwrap() - case[field][k].as_f64().unwrap())
                            .abs()
                            < tol
                    );
                }
            }
        }
    }

    #[test]
    fn no_inference_without_evidence() {
        let mut record = json!({"packets":960,"errors":vec![0;96]});
        for (num, label) in [(0, "clear"), (3, "insufficient")] {
            record["errors"][0] = json!(num);
            let result = read_record(record.to_string().as_bytes())
                .unwrap()
                .analyze("auto")
                .unwrap();
            assert_eq!(
                result,
                json!({"label":label,"backend":"observed","total":num})
            );
        }
        for n in [json!(-1), json!(2.5), json!(961), json!("1")] {
            record["errors"][0] = n;
            assert!(read_record(record.to_string().as_bytes()).is_err());
        }
        record["errors"][0] = json!(0);
        for n in [959, 1427849] {
            record["packets"] = json!(n);
            assert!(read_record(record.to_string().as_bytes()).is_err());
        }
        record["packets"] = json!(960);
        record["extra"] = json!(true);
        assert!(read_record(record.to_string().as_bytes()).is_err());
        assert!(read_record(vec![b' '; 2049].as_slice()).is_err());
        assert!(read_record(
            json!({"packets":960,"errors":vec![0;95]})
                .to_string()
                .as_bytes()
        )
        .is_err());
    }
}
