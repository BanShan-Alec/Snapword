// 一次性开发自检工具：把 render_dot_pixels 在若干状态/缩放下光栅化为放大 BMP，供人眼核对像素形态。
// 运行：cargo run -p dot-window --bin dump_dot -- <outdir>
use std::fs;
use std::io::Write;

use dot_window::render_dot_pixels;

const SRC: usize = 48;
const SCALE_UP: usize = 8;

fn composite(pixels: &[u32], bg: (u8, u8, u8)) -> Vec<u8> {
    let mut out = Vec::with_capacity(SRC * SRC * SCALE_UP * SCALE_UP * 3);
    let side = SRC * SCALE_UP;
    // 先放大到 side×side 的 RGB，再按行写入（bottom-up 在 write_bmp24 处理）
    let mut big = vec![(0u8, 0u8, 0u8); side * side];
    for y in 0..SRC {
        for x in 0..SRC {
            let p = pixels[y * SRC + x];
            let a = ((p >> 24) & 0xff) as f64 / 255.0;
            let r = ((p >> 16) & 0xff) as f64;
            let g = ((p >> 8) & 0xff) as f64;
            let b = (p & 0xff) as f64;
            let rr = (r * a + bg.0 as f64 * (1.0 - a)).round() as u8;
            let gg = (g * a + bg.1 as f64 * (1.0 - a)).round() as u8;
            let bb = (b * a + bg.2 as f64 * (1.0 - a)).round() as u8;
            for dy in 0..SCALE_UP {
                for dx in 0..SCALE_UP {
                    big[(y * SCALE_UP + dy) * side + (x * SCALE_UP + dx)] = (rr, gg, bb);
                }
            }
        }
    }
    for (rr, gg, bb) in big {
        out.push(rr);
        out.push(gg);
        out.push(bb);
    }
    out
}

fn write_bmp24(path: &str, w: usize, h: usize, rgb_topdown: &[u8]) {
    let row_padded = (w * 3 + 3) & !3;
    let image_size = row_padded * h;
    let file_size = 54 + image_size;
    let mut buf: Vec<u8> = Vec::with_capacity(file_size);
    // BITMAPFILEHEADER
    buf.extend_from_slice(b"BM");
    buf.extend_from_slice(&(file_size as u32).to_le_bytes());
    buf.extend_from_slice(&0u32.to_le_bytes());
    buf.extend_from_slice(&54u32.to_le_bytes());
    // BITMAPINFOHEADER
    buf.extend_from_slice(&40u32.to_le_bytes());
    buf.extend_from_slice(&(w as i32).to_le_bytes());
    buf.extend_from_slice(&(h as i32).to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&24u16.to_le_bytes());
    buf.extend_from_slice(&0u32.to_le_bytes());
    buf.extend_from_slice(&(image_size as u32).to_le_bytes());
    buf.extend_from_slice(&2835i32.to_le_bytes());
    buf.extend_from_slice(&2835i32.to_le_bytes());
    buf.extend_from_slice(&0u32.to_le_bytes());
    buf.extend_from_slice(&0u32.to_le_bytes());
    // 像素 bottom-up + BGR
    for y in (0..h).rev() {
        let mut row = Vec::with_capacity(row_padded);
        for x in 0..w {
            let i = (y * w + x) * 3;
            row.push(rgb_topdown[i + 2]); // B
            row.push(rgb_topdown[i + 1]); // G
            row.push(rgb_topdown[i]); // R
        }
        while row.len() < row_padded {
            row.push(0);
        }
        buf.extend_from_slice(&row);
    }
    let mut f = fs::File::create(path).expect("create bmp");
    f.write_all(&buf).expect("write bmp");
}

fn main() {
    let outdir = std::env::args().nth(1).unwrap_or_else(|| ".".to_string());
    let _ = fs::create_dir_all(&outdir);
    let side = SRC * SCALE_UP;

    let frames: [(&str, bool, bool, bool, f64, f64, (u8, u8, u8)); 7] = [
        ("light_default", false, false, false, 1.0, 1.0, (232, 230, 222)),
        ("light_logo", false, true, false, 1.0, 1.0, (232, 230, 222)),
        ("light_inverted", false, false, true, 1.0, 1.0, (232, 230, 222)),
        ("dark_default", true, false, false, 1.0, 1.0, (26, 28, 27)),
        ("dark_logo", true, true, false, 1.0, 1.0, (26, 28, 27)),
        ("hover_1_08", false, false, false, 1.08, 1.0, (232, 230, 222)),
        ("dismiss_0_78", false, false, false, 0.78, 0.35, (232, 230, 222)),
    ];

    for (name, is_dark, logo, inverted, scale, alpha, bg) in frames {
        let px = render_dot_pixels(is_dark, logo, inverted, scale, alpha);
        let rgb = composite(&px, bg);
        let path = format!("{}/dot_{}.bmp", outdir, name);
        write_bmp24(&path, side, side, &rgb);
        println!("wrote {}", path);
    }
}
