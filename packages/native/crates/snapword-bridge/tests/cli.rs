use std::io::Write;
use std::process::{Command, Stdio};

use snapword_bridge::read_frame;

#[test]
fn binary_emits_app_not_running_frame_when_pipe_missing() {
    let endpoint = if cfg!(windows) {
        r"\\.\pipe\snapword-bridge-cli-test-missing-endpoint"
    } else {
        "/tmp/snapword-bridge-cli-test-missing-endpoint.sock"
    };
    let mut child = Command::new(env!("CARGO_BIN_EXE_snapword-bridge"))
        .env("SNAPWORD_BRIDGE_ENDPOINT", endpoint)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("spawn bridge binary");

    {
        let stdin = child.stdin.as_mut().expect("stdin");
        let hello = br#"{"type":"bridge.hello","protocol":"1.0","extensionVersion":"0.1.0"}"#;
        let len = (hello.len() as u32).to_le_bytes();
        stdin.write_all(&len).expect("write len");
        stdin.write_all(hello).expect("write payload");
    }

    let output = child.wait_with_output().expect("wait binary");
    assert!(output.status.success(), "stderr: {}", String::from_utf8_lossy(&output.stderr));

    let mut cursor = std::io::Cursor::new(output.stdout);
    let payload = read_frame(&mut cursor)
        .expect("decode frame")
        .expect("one frame");
    let text = String::from_utf8(payload).expect("utf8");
    assert!(text.contains(r#""type":"translate.error""#));
    assert!(text.contains(r#""code":"BRIDGE_APP_NOT_RUNNING""#));
    assert!(read_frame(&mut cursor).expect("clean eof").is_none());
}
