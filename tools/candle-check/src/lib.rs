//! One dedicated worker, no imports, no shared memory, one sequential stream.
//! All hash computation is RustCrypto sha2 from the transport-ai lock.
#![no_std]
use sha2::{Digest, Sha256};

const CAPACITY: usize = 256 * 1024;
static mut BUFFER: [u8; CAPACITY] = [0; CAPACITY];
static mut HASHER: Option<Sha256> = None;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[no_mangle]
pub extern "C" fn begin() -> *mut u8 {
    // The private Wasm instance is single-threaded and non-reentrant.
    unsafe { HASHER = Some(Sha256::new()) };
    core::ptr::addr_of_mut!(BUFFER).cast()
}

#[no_mangle]
pub extern "C" fn capacity() -> usize {
    CAPACITY
}

#[no_mangle]
pub extern "C" fn absorb(n: usize) {
    assert!(n != 0 && n <= CAPACITY);
    // JS finishes writing the input before this call. No calls back to JS.
    unsafe {
        let hash = &mut *core::ptr::addr_of_mut!(HASHER);
        let bytes = &*core::ptr::addr_of!(BUFFER);
        hash.as_mut().unwrap().update(&bytes[..n]);
    }
}

#[no_mangle]
pub extern "C" fn finish() {
    // Return exactly 32 digest bytes in the now-unused input buffer.
    unsafe {
        let hash = &mut *core::ptr::addr_of_mut!(HASHER);
        let output = &mut *core::ptr::addr_of_mut!(BUFFER);
        output[..32].copy_from_slice(&hash.take().unwrap().finalize());
    }
}
