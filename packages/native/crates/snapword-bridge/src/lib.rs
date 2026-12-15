//! Snapword 扩展桥接薄二进制（B-13 §2 / §4）。
//!
//! 仅做三件事：按 4 字节小端长度前缀读取 stdin 帧、原样转发至主进程本机 IPC、
//! 把响应帧写回 stdout。不持有任何密钥、不做文本处理/缓存/排队/策略判断。
//! 所有诊断日志一律写 stderr；stdout 仅允许出现合法帧。

use std::fmt;
use std::fs::OpenOptions;
use std::io::{self, Read, Write};

pub const MAX_FRAME_BYTES: u32 = 1024 * 1024;

/// 与 B-13 §11 对齐的合法出站消息：主进程未运行时立即回写一帧错误后退出。
pub const APP_NOT_RUNNING_FRAME: &str = r#"{"type":"translate.error","requestId":"bridge","code":"BRIDGE_APP_NOT_RUNNING","message":"Snapword desktop app is not running","retryable":false}"#;

#[derive(Debug)]
pub enum FrameError {
    ZeroLength,
    TooLarge(u32),
    UnexpectedEof,
    Io(io::Error),
}

impl fmt::Display for FrameError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FrameError::ZeroLength => write!(f, "zero-length frame"),
            FrameError::TooLarge(len) => {
                write!(f, "frame too large: {len} > {MAX_FRAME_BYTES}")
            }
            FrameError::UnexpectedEof => write!(f, "unexpected EOF inside frame"),
            FrameError::Io(err) => write!(f, "io error: {err}"),
        }
    }
}

impl std::error::Error for FrameError {}

impl From<io::Error> for FrameError {
    fn from(err: io::Error) -> Self {
        FrameError::Io(err)
    }
}

/// 读取一帧。干净 EOF（帧边界）返回 `Ok(None)`；半帧/零长度/超限均返回错误。
pub fn read_frame<R: Read>(reader: &mut R) -> Result<Option<Vec<u8>>, FrameError> {
    let mut header = [0u8; 4];
    let mut read = 0usize;
    while read < 4 {
        match reader.read(&mut header[read..]) {
            Ok(0) => {
                if read == 0 {
                    return Ok(None);
                }
                return Err(FrameError::UnexpectedEof);
            }
            Ok(n) => read += n,
            Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
            Err(err) => return Err(FrameError::Io(err)),
        }
    }

    let length = u32::from_le_bytes(header);
    if length == 0 {
        return Err(FrameError::ZeroLength);
    }
    if length > MAX_FRAME_BYTES {
        return Err(FrameError::TooLarge(length));
    }

    let mut payload = vec![0u8; length as usize];
    reader.read_exact(&mut payload).map_err(|err| {
        if err.kind() == io::ErrorKind::UnexpectedEof {
            FrameError::UnexpectedEof
        } else {
            FrameError::Io(err)
        }
    })?;
    Ok(Some(payload))
}

/// 写入一帧（4 字节小端长度前缀 + UTF-8 JSON 正文），并立即 flush。
pub fn write_frame<W: Write>(writer: &mut W, payload: &[u8]) -> Result<(), FrameError> {
    if payload.is_empty() {
        return Err(FrameError::ZeroLength);
    }
    if payload.len() > MAX_FRAME_BYTES as usize {
        return Err(FrameError::TooLarge(payload.len() as u32));
    }
    let length = (payload.len() as u32).to_le_bytes();
    writer.write_all(&length)?;
    writer.write_all(payload)?;
    writer.flush()?;
    Ok(())
}

/// 单向帧泵：逐帧读取并原样转发，读到干净 EOF 返回 `Ok(())`。
pub fn pump_frames<R: Read, W: Write>(reader: &mut R, writer: &mut W) -> Result<(), FrameError> {
    while let Some(payload) = read_frame(reader)? {
        write_frame(writer, &payload)?;
    }
    Ok(())
}

/// 从累积字节缓冲区中取出所有完整帧（校验长度前缀，零长度/超限直接报错）。
pub fn take_complete_frames(buffer: &mut Vec<u8>) -> Result<Vec<Vec<u8>>, FrameError> {
    let mut frames = Vec::new();
    loop {
        if buffer.len() < 4 {
            break;
        }
        let length = u32::from_le_bytes([buffer[0], buffer[1], buffer[2], buffer[3]]);
        if length == 0 {
            return Err(FrameError::ZeroLength);
        }
        if length > MAX_FRAME_BYTES {
            return Err(FrameError::TooLarge(length));
        }
        let frame_end = 4 + length as usize;
        if buffer.len() < frame_end {
            break;
        }
        frames.push(buffer[4..frame_end].to_vec());
        buffer.drain(..frame_end);
    }
    Ok(frames)
}

/// Windows 命名管道客户端句柄上的非阻塞可读字节数探测。
/// 同步句柄上并发阻塞读会阻塞同句柄写，因此主线程以 PeekNamedPipe 轮询 + 有数据才 read。
#[cfg(windows)]
pub fn peek_pipe_available(transport: &Transport) -> io::Result<u32> {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn PeekNamedPipe(
            h_named_pipe: *mut c_void,
            lp_buffer: *mut c_void,
            n_buffer_size: u32,
            lp_bytes_read: *mut u32,
            lp_total_bytes_avail: *mut u32,
            lp_bytes_left_this_message: *mut u32,
        ) -> i32;
    }

    match transport {
        Transport::Pipe(file) => {
            let handle = file.as_raw_handle() as *mut c_void;
            let mut available: u32 = 0;
            let ok = unsafe {
                PeekNamedPipe(
                    handle,
                    std::ptr::null_mut(),
                    0,
                    std::ptr::null_mut(),
                    &mut available,
                    std::ptr::null_mut(),
                )
            };
            if ok == 0 {
                Err(io::Error::last_os_error())
            } else {
                Ok(available)
            }
        }
    }
}

#[cfg(windows)]
pub fn is_pipe_disconnected_error(err: &io::Error) -> bool {
    matches!(err.raw_os_error(), Some(109) | Some(232) | Some(233))
}

/// Windows 主线程的 pipe -> stdout 转发循环。
/// 不使用阻塞 read，避免与 stdin -> pipe 写线程在同一同步管道句柄上互相阻塞。
#[cfg(windows)]
pub fn pump_pipe_to_writer<W: Write>(
    transport: &mut Transport,
    writer: &mut W,
) -> Result<(), FrameError> {
    let mut pending: Vec<u8> = Vec::new();
    loop {
        match peek_pipe_available(transport) {
            Ok(0) => std::thread::sleep(std::time::Duration::from_millis(1)),
            Ok(available) => {
                let to_read = available.min(8192) as usize;
                let mut chunk = vec![0u8; to_read];
                let n = transport.read(&mut chunk)?;
                pending.extend_from_slice(&chunk[..n]);
                for payload in take_complete_frames(&mut pending)? {
                    write_frame(writer, &payload)?;
                }
            }
            Err(err) if is_pipe_disconnected_error(&err) => return Ok(()),
            Err(err) => return Err(FrameError::Io(err)),
        }
    }
}

pub fn write_app_not_running_frame<W: Write>(writer: &mut W) -> Result<(), io::Error> {
    write_frame(writer, APP_NOT_RUNNING_FRAME.as_bytes()).map_err(|err| match err {
        FrameError::Io(io_err) => io_err,
        other => io::Error::new(io::ErrorKind::Other, other.to_string()),
    })
}

/// 主进程未运行时，立即向 stdout 回写一帧 `BRIDGE_APP_NOT_RUNNING` 后干净退出。
pub fn connect_or_report<W: Write>(endpoint: &str, stdout: &mut W) -> Result<Option<Transport>, io::Error> {
    match Transport::connect(endpoint) {
        Ok(transport) => Ok(Some(transport)),
        Err(_) => {
            write_app_not_running_frame(stdout)?;
            stdout.flush()?;
            Ok(None)
        }
    }
}

/// 与主进程的本机 IPC 传输（Windows 命名管道 / Unix domain socket）。
pub enum Transport {
    #[cfg(windows)]
    Pipe(std::fs::File),
    #[cfg(unix)]
    Unix(std::os::unix::net::UnixStream),
}

impl Transport {
    pub fn connect(endpoint: &str) -> io::Result<Self> {
        #[cfg(windows)]
        {
            let file = OpenOptions::new().read(true).write(true).open(endpoint)?;
            Ok(Transport::Pipe(file))
        }
        #[cfg(unix)]
        {
            let stream = std::os::unix::net::UnixStream::connect(endpoint)?;
            Ok(Transport::Unix(stream))
        }
    }

    pub fn try_clone(&self) -> io::Result<Self> {
        match self {
            #[cfg(windows)]
            Transport::Pipe(file) => Ok(Transport::Pipe(file.try_clone()?)),
            #[cfg(unix)]
            Transport::Unix(stream) => Ok(Transport::Unix(stream.try_clone()?)),
        }
    }
}

impl Read for Transport {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            #[cfg(windows)]
            Transport::Pipe(file) => file.read(buf),
            #[cfg(unix)]
            Transport::Unix(stream) => stream.read(buf),
        }
    }
}

impl Write for Transport {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self {
            #[cfg(windows)]
            Transport::Pipe(file) => file.write(buf),
            #[cfg(unix)]
            Transport::Unix(stream) => stream.write(buf),
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        match self {
            #[cfg(windows)]
            Transport::Pipe(file) => file.flush(),
            #[cfg(unix)]
            Transport::Unix(stream) => stream.flush(),
        }
    }
}

/// 解析当前用户标识以构造与主进程一致的端点。
/// 优先环境变量 `SNAPWORD_BRIDGE_ENDPOINT`（仅用于本地联调/测试覆写）。
pub fn resolve_endpoint() -> String {
    if let Ok(override_endpoint) = std::env::var("SNAPWORD_BRIDGE_ENDPOINT") {
        let trimmed = override_endpoint.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    default_endpoint()
}

#[cfg(windows)]
pub fn default_endpoint() -> String {
    format!(r"\\.\pipe\snapword-ext-{}", current_user_sid())
}

#[cfg(unix)]
pub fn default_endpoint() -> String {
    format!("/tmp/snapword-ext-{}.sock", current_user_id())
}

#[cfg(windows)]
fn current_user_sid() -> String {
    if let Ok(output) = std::process::Command::new("whoami")
        .args(["/user", "/fo", "csv", "/nh"])
        .output()
    {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout);
            if let Some(sid) = parse_whoami_sid(&text) {
                return sid;
            }
        }
    }
    fallback_user_identifier()
}

#[cfg(windows)]
pub fn parse_whoami_sid(output: &str) -> Option<String> {
    let line = output.lines().map(str::trim).find(|line| !line.is_empty())?;
    let fields = split_csv_line(line);
    let candidate = fields
        .iter()
        .rev()
        .map(|field| field.trim())
        .find(|field| !field.is_empty())?;
    if is_valid_sid(candidate) {
        Some(candidate.to_string())
    } else {
        None
    }
}

#[cfg(windows)]
fn split_csv_line(line: &str) -> Vec<String> {
    let mut fields = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '"' => {
                if in_quotes && chars.peek() == Some(&'"') {
                    current.push('"');
                    chars.next();
                } else {
                    in_quotes = !in_quotes;
                }
            }
            ',' if !in_quotes => {
                fields.push(current.trim().to_string());
                current.clear();
            }
            _ => current.push(ch),
        }
    }
    fields.push(current.trim().to_string());
    fields
}

#[cfg(windows)]
fn is_valid_sid(value: &str) -> bool {
    value.starts_with("S-") && value.len() > 2
}

#[cfg(unix)]
fn current_user_id() -> String {
    if let Ok(output) = std::process::Command::new("id").arg("-u").output() {
        if output.status.success() {
            let uid = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !uid.is_empty() {
                return uid;
            }
        }
    }
    fallback_user_identifier()
}

fn fallback_user_identifier() -> String {
    std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| "default".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn frame_bytes(payload: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        write_frame(&mut out, payload).expect("write frame");
        out
    }

    #[test]
    fn frame_roundtrip_handles_utf8_payload() {
        let payload = r#"{"type":"translate.done","text":"敏捷的棕色狐狸"}"#.as_bytes();
        let encoded = frame_bytes(payload);
        let mut cursor = Cursor::new(encoded);
        let decoded = read_frame(&mut cursor).expect("read frame").expect("frame");
        assert_eq!(decoded, payload);
        assert!(read_frame(&mut cursor).expect("clean eof").is_none());
    }

    #[test]
    fn half_frames_and_multiple_frames_are_transparent() {
        let a = frame_bytes(b"{\"type\":\"bridge.hello\"}");
        let b = frame_bytes(b"{\"type\":\"translate.abort\"}");
        let mut combined = Vec::new();
        combined.extend_from_slice(&a);
        combined.extend_from_slice(&b);

        struct Chunked {
            data: Vec<u8>,
            offset: usize,
            step: usize,
        }
        impl Read for Chunked {
            fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
                if self.offset >= self.data.len() {
                    return Ok(0);
                }
                let remaining = self.data.len() - self.offset;
                let n = remaining.min(self.step).min(buf.len());
                buf[..n].copy_from_slice(&self.data[self.offset..self.offset + n]);
                self.offset += n;
                Ok(n)
            }
        }

        let mut reader = Chunked {
            data: combined.clone(),
            offset: 0,
            step: 3,
        };
        let mut out = Vec::new();
        pump_frames(&mut reader, &mut out).expect("pump");
        assert_eq!(out, combined);
    }

    #[test]
    fn zero_length_and_oversized_frames_are_rejected() {
        let mut zero = Cursor::new(vec![0u8; 4]);
        assert!(matches!(read_frame(&mut zero), Err(FrameError::ZeroLength)));

        let mut oversized = Vec::new();
        oversized.extend_from_slice(&(MAX_FRAME_BYTES + 1).to_le_bytes());
        let mut oversized_cursor = Cursor::new(oversized);
        assert!(matches!(
            read_frame(&mut oversized_cursor),
            Err(FrameError::TooLarge(_))
        ));

        let mut empty_write = Vec::new();
        assert!(matches!(
            write_frame(&mut empty_write, &[]),
            Err(FrameError::ZeroLength)
        ));
    }

    #[test]
    fn truncated_header_or_payload_reports_unexpected_eof() {
        let mut partial_header = Cursor::new(vec![1u8, 0u8]);
        assert!(matches!(
            read_frame(&mut partial_header),
            Err(FrameError::UnexpectedEof)
        ));

        let mut partial_payload = Vec::new();
        partial_payload.extend_from_slice(&10u32.to_le_bytes());
        partial_payload.extend_from_slice(b"abc");
        let mut cursor = Cursor::new(partial_payload);
        assert!(matches!(
            read_frame(&mut cursor),
            Err(FrameError::UnexpectedEof)
        ));
    }

    #[test]
    fn unavailable_endpoint_writes_app_not_running_error_frame() {
        let endpoint = if cfg!(windows) {
            r"\\.\pipe\snapword-bridge-test-missing-endpoint"
        } else {
            "/tmp/snapword-bridge-test-missing-endpoint.sock"
        };
        let mut stdout = Vec::new();
        let transport = connect_or_report(endpoint, &mut stdout).expect("connect report");
        assert!(transport.is_none());

        let mut cursor = Cursor::new(stdout);
        let payload = read_frame(&mut cursor)
            .expect("read error frame")
            .expect("one frame");
        let text = String::from_utf8(payload).expect("utf8");
        assert!(text.contains(r#""type":"translate.error""#));
        assert!(text.contains(r#""code":"BRIDGE_APP_NOT_RUNNING""#));
        assert!(text.contains(r#""retryable":false"#));
        assert!(read_frame(&mut cursor).expect("clean eof").is_none());
    }

    #[test]
    fn duplex_pump_forwards_frames_and_propagates_disconnect() {
        use std::net::{TcpListener, TcpStream};
        use std::thread;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind test listener");
        let addr = listener.local_addr().expect("local addr");

        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().expect("accept");
            let mut reader = socket.try_clone().expect("clone server socket");
            let mut received = Vec::new();
            pump_frames(&mut reader, &mut received).expect("server read pump");
            assert_eq!(received, frame_bytes(b"{\"type\":\"bridge.hello\"}"));

            write_frame(&mut socket, b"{\"type\":\"bridge.welcome\"}").expect("write welcome");
            // socket 离开作用域关闭 → 客户端读到干净 EOF（断连传播）
        });

        let mut client = TcpStream::connect(addr).expect("connect");
        let mut writer = client.try_clone().expect("clone client socket");
        let request = frame_bytes(b"{\"type\":\"bridge.hello\"}");
        let split = request.len() / 2;
        writer.write_all(&request[..split]).expect("write first half");
        writer.write_all(&request[split..]).expect("write second half");
        writer
            .shutdown(std::net::Shutdown::Write)
            .expect("shutdown write");

        let mut received = Vec::new();
        pump_frames(&mut client, &mut received).expect("client read pump");
        assert_eq!(received, frame_bytes(b"{\"type\":\"bridge.welcome\"}"));
        server.join().expect("server join");
    }

    #[test]
    fn peer_disconnect_ends_pump_at_frame_boundary_without_error() {
        use std::net::{TcpListener, TcpStream};
        use std::thread;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind test listener");
        let addr = listener.local_addr().expect("local addr");
        let server = thread::spawn(move || {
            let (socket, _) = listener.accept().expect("accept");
            drop(socket);
        });

        let mut client = TcpStream::connect(addr).expect("connect");
        let mut received = Vec::new();
        pump_frames(&mut client, &mut received).expect("pump ends cleanly");
        assert!(received.is_empty());
        server.join().expect("server join");
    }

    #[test]
    fn endpoint_defaults_follow_b13_pipe_or_socket_shape() {
        let endpoint = default_endpoint();
        if cfg!(windows) {
            assert!(endpoint.starts_with(r"\\.\pipe\snapword-ext-"));
        } else {
            assert!(endpoint.starts_with("/tmp/snapword-ext-"));
            assert!(endpoint.ends_with(".sock"));
        }
        assert!(endpoint.len() < 104, "Unix socket path must stay under 104 bytes");
    }

    #[test]
    fn take_complete_frames_handles_partial_buffer_and_rejects_bad_headers() {
        let mut buf = Vec::new();
        let a = frame_bytes(b"a");
        let b = frame_bytes(b"b");
        buf.extend_from_slice(&a);
        buf.extend_from_slice(&b[..3]);
        assert_eq!(
            take_complete_frames(&mut buf).expect("decode"),
            vec![b"a".to_vec()]
        );
        assert_eq!(buf, &b[..3]);
        buf.extend_from_slice(&b[3..]);
        assert_eq!(
            take_complete_frames(&mut buf).expect("decode rest"),
            vec![b"b".to_vec()]
        );
        assert!(buf.is_empty());

        let mut bad = vec![0u8; 4];
        assert!(matches!(
            take_complete_frames(&mut bad),
            Err(FrameError::ZeroLength)
        ));
    }

    #[cfg(windows)]
    #[test]
    fn parses_sid_from_whoami_csv_output() {
        let sample = "\"DESKTOP-ABC\\Alice\",\"S-1-5-21-123-456-789-1001\"\r\n";
        assert_eq!(
            parse_whoami_sid(sample),
            Some("S-1-5-21-123-456-789-1001".to_string())
        );
        assert_eq!(parse_whoami_sid("garbage"), None);
    }
}
