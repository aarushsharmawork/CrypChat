//! Ephemeral test peer for the WebAssembly compatibility check.
use crypchat_core::Device;
use std::io::{self, BufRead};
use std::time::{SystemTime, UNIX_EPOCH};

fn main() -> io::Result<()> {
    let mut device = Device::new();
    for line in io::stdin().lock().lines() {
        let (op, data): (String, String) = serde_json::from_str(&line?)?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(io::Error::other)?;
        println!("{}", device.request(&op, &data, now.as_millis() as f64));
    }
    Ok(())
}
