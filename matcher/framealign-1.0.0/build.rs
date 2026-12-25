// SPDX-License-Identifier: LGPL-2.1-or-later
// The optional native CLI adapter uses the system compiler and OpenCV.
// The normal build has no compiler, header or pkg-config requirements beyond Rust.
use std::{env, path::PathBuf, process::Command};

fn pkg(option: &str) -> String {
    let result = Command::new(env::var_os("PKG_CONFIG").unwrap_or_else(|| "pkg-config".into()))
        .args([option, "opencv4"])
        .output()
        .expect("opencv-phash needs pkg-config and OpenCV 4 with img_hash");
    assert!(
        result.status.success(),
        "OpenCV 4 (opencv4.pc) not found: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    String::from_utf8(result.stdout)
        .expect("Invalid pkg-config output")
        .trim()
        .to_owned()
}

fn tool(key: &str, default: &str) -> Command {
    Command::new(env::var_os(key).unwrap_or_else(|| default.into()))
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if env::var_os("CARGO_FEATURE_OPENCV_PHASH").is_none()
        || env::var("CARGO_CFG_TARGET_FAMILY")
            .unwrap()
            .split(',')
            .any(|f| f == "wasm")
    {
        return;
    }
    assert_eq!(
        env::var_os("HOST"),
        env::var_os("TARGET"),
        "opencv-phash requires a native build"
    );
    println!("cargo:rerun-if-changed=opencv_phash.cpp");
    for k in [
        "PKG_CONFIG",
        "PKG_CONFIG_PATH",
        "PKG_CONFIG_LIBDIR",
        "CXX",
        "AR",
    ] {
        println!("cargo:rerun-if-env-changed={k}");
    }
    let flags = pkg("--libs-only-l");
    for lib in ["-lopencv_img_hash", "-lopencv_core"] {
        assert!(
            flags.split_whitespace().any(|f| f == lib),
            "OpenCV needs {lib} (with contrib img_hash)"
        );
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let obj = out.join("opencv_phash.o");
    let ok = tool("CXX", "c++")
        .args(["-std=c++17", "-O2", "-fPIC", "-c", "opencv_phash.cpp", "-o"])
        .arg(&obj)
        .args(pkg("--cflags").split_whitespace())
        .status()
        .expect("Cannot start C++ compiler");
    assert!(ok.success(), "OpenCV pHash adapter failed to compile");
    let ok = tool("AR", "ar")
        .arg("crs")
        .arg(out.join("libframealign_opencv.a"))
        .arg(obj)
        .status()
        .expect("Cannot start archiver");
    assert!(ok.success(), "OpenCV pHash archive failed");
    println!("cargo:rustc-link-search=native={}", out.display());
    println!(
        "cargo:rustc-link-search=native={}",
        pkg("--variable=libdir")
    );
    println!("cargo:rustc-link-lib=static=framealign_opencv");
    println!("cargo:rustc-link-lib=opencv_img_hash");
    println!("cargo:rustc-link-lib=opencv_core");
    let stdlib = if env::var("CARGO_CFG_TARGET_VENDOR").unwrap() == "apple" {
        "c++"
    } else {
        "stdc++"
    };
    println!("cargo:rustc-link-lib={stdlib}");
}
