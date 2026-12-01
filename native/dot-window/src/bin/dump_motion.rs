// 开发自检：把出现/悬停/消失的缓动曲线按时间采样，拼成横向帧带，供人眼核对运动曲线。
// 运行：cargo run -p dot-window --bin dump_motion -- <outdir>
use std::fs;
use std::io::Write;

use dot_window::render_dot_pixels;

const SRC: usize = 48;
const UP: usize = 6;
const GAP: usize = 6;

fn ease_out_cubic(t: f64) -> f64 {
    let t = t.clamp(0.0, 1.0);
    1.0 - (1.0 - t).powi(3)
}

fn frame_rgb(pixels: &[u32], bg: (u8, u8, u8)) -> Vec<(u8, u8, u8)> {
    let mut f = vec![(0u8, 0u8, 0u8); SRC * SRC];
    for i in 0..SRC * SRC {
        let p = pixels[i];
        let a = ((p >> 24) & 0xff) as f64 / 255.0;
        let r = ((p >> 16) & 0xff) as f64;
        let g = ((p >> 8) & 0xff) as f64;
        let b = (p & 0xff) as f64;
        f[i] = (
            (r * a + bg.0 as f64 * (1.0 - a)).round() as u8,
            (g * a + bg.1 as f64 * (1.0 - a)).round() as u8,
            (b * a + bg.2 as f64 * (1.0 - a)).round() as u8,
        );
    }
    f
}

fn write_bmp24(path: &str, w: usize, h: usize, rgb_topdown: &[u8]) {
    let row_padded = (w * 3 + 3) & !3;
    let image_size = row_padded * h;
    let file_size = 54 + image_size;
    let mut buf: Vec<u8> = Vec::with_capacity(file_size);
    buf.extend_from_slice(b"BM");
    buf.extend_from_slice(&(file_size as u32).to_le_bytes());
    buf.extend_from_slice(&0u32.to_le_bytes());
    buf.extend_from_slice(&54u32.to_le_bytes());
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
    for y in (0..h).rev() {
        let mut row = Vec::with_capacity(row_padded);
        for x in 0..w {
            let i = (y * w + x) * 3;
            row.push(rgb_topdown[i + 2]);
            row.push(rgb_topdown[i + 1]);
            row.push(rgb_topdown[i]);
        }
        while row.len() < row_padded {
            row.push(0);
        }
        buf.extend_from_slice(&row);
    }
    fs::File::create(path).unwrap().write_all(&buf).unwrap();
}

// frames: (scale, alpha)
fn strip(outdir: &str, name: &str, frames: &[(f64, f64)], bg: (u8, u8, u8), is_dark: bool) {
    let n = frames.len();
    let fw = SRC * UP;
    let w = n * fw + (n - 1) * GAP;
    let h = SRC * UP;
    let mut canvas = vec![bg; w * h];
    for (fi, &(scale, alpha)) in frames.iter().enumerate() {
        let px = render_dot_pixels(is_dark, false, false, scale, alpha);
        let f = frame_rgb(&px, bg);
        let x0 = fi * (fw + GAP);
        for y in 0..fw {
            for x in 0..fw {
                let sx = x / UP;
                let sy = y / UP;
                canvas[(y) * w + (x0 + x)] = f[sy * SRC + sx];
            }
        }
    }
    let mut rgb = Vec::with_capacity(w * h * 3);
    for &(r, g, b) in &canvas {
        rgb.push(r);
        rgb.push(g);
        rgb.push(b);
    }
    let path = format!("{}/motion_{}.bmp", outdir, name);
    write_bmp24(&path, w, h, &rgb);
    println!("wrote {}", path);
}

fn main() {
    let outdir = std::env::args().nth(1).unwrap_or_else(|| ".".to_string());
    let _ = fs::create_dir_all(&outdir);
    let light = (232u8, 230u8, 222u8);

    // 出现：0.72 -> 1.0，7 帧
    let mut appear = Vec::new();
    for i in 0..7 {
        let t = i as f64 / 6.0;
        let e = ease_out_cubic(t);
        appear.push((0.72 + (1.0 - 0.72) * e, 1.0));
    }
    strip(&outdir, "appear_90ms", &appear, light, false);

    // 悬停：1.0 -> 1.08，5 帧
    let mut hover = Vec::new();
    for i in 0..5 {
        let t = i as f64 / 4.0;
        let e = ease_out_cubic(t);
        hover.push((1.0 + (1.08 - 1.0) * e, 1.0));
    }
    strip(&outdir, "hover_100ms", &hover, light, false);

    // 消失：scale 1.0->0.78, alpha 1->0，5 帧
    let mut dismiss = Vec::new();
    for i in 0..5 {
        let t = i as f64 / 4.0;
        let e = ease_out_cubic(t);
        dismiss.push((1.0 + (0.78 - 1.0) * e, 1.0 + (0.0 - 1.0) * e));
    }
    strip(&outdir, "dismiss_70ms", &dismiss, light, false);
}
