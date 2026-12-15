use std::io;
use std::thread;

use snapword_bridge::{connect_or_report, pump_frames, resolve_endpoint};

fn main() {
    let endpoint = resolve_endpoint();

    let stdout = io::stdout();
    let mut stdout_lock = stdout.lock();

    let transport = match connect_or_report(&endpoint, &mut stdout_lock) {
        Ok(Some(transport)) => transport,
        Ok(None) => return,
        Err(err) => {
            eprintln!("[snapword-bridge] failed to emit error frame: {err}");
            std::process::exit(1);
        }
    };

    let mut reader_transport = match transport.try_clone() {
        Ok(transport) => transport,
        Err(err) => {
            eprintln!("[snapword-bridge] failed to clone pipe transport: {err}");
            std::process::exit(1);
        }
    };

    // stdin -> pipe：stdin EOF（扩展端口关闭或 SW 回收）立即结束进程以关闭管道连接，
    // 主进程观察到断开后等价于取消该连接全部在途请求。
    let stdin_thread = thread::spawn(move || {
        let stdin = io::stdin();
        let mut stdin_lock = stdin.lock();
        let mut writer = transport;
        match pump_frames(&mut stdin_lock, &mut writer) {
            Ok(()) => std::process::exit(0),
            Err(err) => {
                eprintln!("[snapword-bridge] stdin forwarding failed: {err}");
                std::process::exit(1);
            }
        }
    });

    // pipe -> stdout：主进程退出导致管道 EOF 时主线程返回，进程结束不残留僵尸进程。
    #[cfg(windows)]
    let result = snapword_bridge::pump_pipe_to_writer(&mut reader_transport, &mut stdout_lock);
    #[cfg(not(windows))]
    let result = {
        let mut reader = reader_transport;
        pump_frames(&mut reader, &mut stdout_lock)
    };
    if let Err(err) = result {
        eprintln!("[snapword-bridge] pipe forwarding failed: {err}");
        std::process::exit(1);
    }
    let _ = stdin_thread;
}
