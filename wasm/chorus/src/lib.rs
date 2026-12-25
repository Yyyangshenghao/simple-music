//! 找歌曲高潮：整首解码后提取每帧的音高分布，挑出“在别处重复得最像、同时更响”的一段。
//! 只导出 `alloc` / `analyze` 两个 C 接口，不依赖 wasm-bindgen；每首歌用新实例，结束即整体释放内存。

use rustfft::{num_complex::Complex, Fft, FftPlanner};
use std::{f32::consts::PI, io::Cursor, sync::Arc};
use symphonia::core::{
    audio::SampleBuffer, codecs::DecoderOptions, errors::Error, formats::FormatOptions,
    io::MediaSourceStream, meta::MetadataOptions, probe::Hint,
};

/// 分析用采样率约 11 kHz：覆盖人声与主旋律的 110–2200 Hz 已足够。
const TARGET_RATE: f32 = 11025.0;
const FRAME: usize = 4096;
const HOP: usize = 2048;
const PITCHES: usize = 12;
/// 比较重复用的窗口长度（秒）与响度权重，用 150 首带平台标注的歌调出。
const WINDOW_SEC: f32 = 12.0;
const LOUDNESS_WEIGHT: f32 = 0.3;

struct Features {
    chroma: Vec<[f32; PITCHES]>,
    loudness: Vec<f32>,
    fps: f32,
    seconds: f32,
}

struct Analyzer {
    fft: Arc<dyn Fft<f32>>,
    window: Vec<f32>,
    bins: Vec<(usize, usize)>,
    buffer: Vec<Complex<f32>>,
    scratch: Vec<Complex<f32>>,
}

impl Analyzer {
    fn new(rate: f32) -> Self {
        let fft = FftPlanner::new().plan_fft_forward(FRAME);
        let bins = (1..FRAME / 2)
            .filter_map(|bin| {
                let freq = bin as f32 * rate / FRAME as f32;
                if !(110.0..=2200.0).contains(&freq) {
                    return None;
                }
                let pitch = 12.0 * (freq / 440.0).log2() + 69.0;
                Some((bin, (pitch.round() as i32).rem_euclid(12) as usize))
            })
            .collect();
        Analyzer {
            window: (0..FRAME).map(|i| 0.5 - 0.5 * (2.0 * PI * i as f32 / FRAME as f32).cos()).collect(),
            bins,
            buffer: vec![Complex::default(); FRAME],
            scratch: vec![Complex::default(); fft.get_inplace_scratch_len()],
            fft,
        }
    }

    fn frame(&mut self, samples: &[f32], out: &mut Features) {
        let mut energy = 0.0;
        for i in 0..FRAME {
            self.buffer[i] = Complex::new(samples[i] * self.window[i], 0.0);
            energy += samples[i] * samples[i];
        }
        self.fft.process_with_scratch(&mut self.buffer, &mut self.scratch);
        let mut chroma = [0f32; PITCHES];
        for &(bin, pitch) in &self.bins {
            chroma[pitch] += self.buffer[bin].norm();
        }
        for value in &mut chroma {
            *value = (1.0 + 100.0 * *value / FRAME as f32).ln();
        }
        let mean = chroma.iter().sum::<f32>() / PITCHES as f32;
        for value in &mut chroma {
            *value -= mean;
        }
        let norm = chroma.iter().map(|v| v * v).sum::<f32>().sqrt().max(1e-6);
        for value in &mut chroma {
            *value /= norm;
        }
        out.chroma.push(chroma);
        out.loudness.push(10.0 * (energy / FRAME as f32 + 1e-9).log10());
    }
}

/// 边解码边降采样，只保留特征，不留整首 PCM。
fn features(data: Vec<u8>) -> Option<Features> {
    let stream = MediaSourceStream::new(Box::new(Cursor::new(data)), Default::default());
    let mut format = symphonia::default::get_probe()
        .format(&Hint::new(), stream, &FormatOptions::default(), &MetadataOptions::default())
        .ok()?
        .format;
    let track = format.default_track()?.clone();
    let mut decoder = symphonia::default::get_codecs().make(&track.codec_params, &DecoderOptions::default()).ok()?;

    let mut state: Option<(usize, Vec<f32>, Analyzer, Features)> = None;
    let mut raw: Vec<f32> = Vec::new();
    let mut low: Vec<f32> = Vec::new();
    let mut samples: Option<SampleBuffer<f32>> = None;
    let mut decoded = 0u64;
    let mut source_rate = 0u32;
    while let Ok(packet) = format.next_packet() {
        if packet.track_id() != track.id {
            continue;
        }
        let audio = match decoder.decode(&packet) {
            Ok(audio) => audio,
            Err(Error::DecodeError(_)) => continue,
            Err(_) => break,
        };
        let spec = *audio.spec();
        let frames = audio.frames();
        if frames == 0 {
            continue;
        }
        // 采样率以实际解码结果为准：HE-AAC 等容器里写的可能不一致。
        let (step, taps, analyzer, out) = state.get_or_insert_with(|| {
            source_rate = spec.rate;
            let step = ((spec.rate as f32 / TARGET_RATE).round() as usize).max(1);
            let rate = spec.rate as f32 / step as f32;
            let empty = Features { chroma: vec![], loudness: vec![], fps: rate / HOP as f32, seconds: 0.0 };
            (step, low_pass(step), Analyzer::new(rate), empty)
        });
        if spec.rate != source_rate {
            return None;
        }
        if samples.as_ref().map_or(true, |buffer| buffer.capacity() < frames * spec.channels.count()) {
            samples = Some(SampleBuffer::new(audio.capacity() as u64, spec));
        }
        let buffer = samples.as_mut()?;
        buffer.copy_interleaved_ref(audio);
        let channels = spec.channels.count();
        let second = channels.min(2) - 1;
        raw.extend(buffer.samples().chunks_exact(channels).map(|frame| (frame[0] + frame[second]) * 0.5));
        decoded += frames as u64;

        let mut at = 0;
        while at + taps.len() <= raw.len() {
            low.push(raw[at..at + taps.len()].iter().zip(taps.iter()).map(|(a, b)| a * b).sum());
            at += *step;
        }
        raw.drain(..at.min(raw.len()));
        let mut at = 0;
        while at + FRAME <= low.len() {
            analyzer.frame(&low[at..at + FRAME], out);
            at += HOP;
        }
        low.drain(..at);
    }
    let (_, _, _, mut out) = state?;
    out.seconds = decoded as f32 / source_rate as f32;
    Some(out)
}

/// 降采样前的加窗 sinc 低通。
fn low_pass(step: usize) -> Vec<f32> {
    if step == 1 {
        return vec![1.0];
    }
    let length = step * 8;
    let center = (length as f32 - 1.0) / 2.0;
    let cutoff = 0.88 / step as f32;
    (0..length)
        .map(|i| {
            let x = i as f32 - center;
            let hamming = 0.54 - 0.46 * (2.0 * PI * i as f32 / (length as f32 - 1.0)).cos();
            (PI * x * cutoff).sin() / (PI * x) * hamming
        })
        .collect()
}

/// 对每个起点，找它与全曲其他位置最像的两处（音高分布沿时间对齐后的平均相似度）。
fn pick(features: &Features) -> Option<f32> {
    let count = features.chroma.len();
    let window = (WINDOW_SEC * features.fps) as usize;
    if window < 4 || count < window * 3 {
        return None;
    }
    let starts = count - window;
    let mut best = vec![[0f32; 2]; starts];
    let mut similarity = vec![0f32; count];
    for lag in window..=starts {
        let length = count - lag;
        for i in 0..length {
            let (a, b) = (&features.chroma[i], &features.chroma[i + lag]);
            similarity[i] = (0..PITCHES).map(|k| a[k] * b[k]).sum();
        }
        let mut sum: f32 = similarity[..window].iter().sum();
        for i in 0..=length - window {
            if i > 0 {
                sum += similarity[i + window - 1] - similarity[i - 1];
            }
            let value = sum / window as f32;
            if i < starts {
                keep(&mut best[i], value);
            }
            if i + lag < starts {
                keep(&mut best[i + lag], value);
            }
        }
    }
    let mut total = vec![0f32; count + 1];
    for i in 0..count {
        total[i + 1] = total[i] + features.loudness[i].max(-50.0);
    }
    let average = total[count] / count as f32;
    let score = |i: usize| {
        let repeat = (best[i][0] + best[i][1] * 0.7) / 1.7;
        let loud = (((total[i + window] - total[i]) / window as f32 - average) / 6.0).clamp(-1.0, 1.0);
        // 前奏与尾奏也常常重复，压低它们。
        let position = match i as f32 / count as f32 {
            p if p < 0.1 => -0.5,
            p if p > 0.8 => -0.3,
            _ => 0.0,
        };
        repeat + LOUDNESS_WEIGHT * loud + position
    };
    let winner = (0..starts).map(|i| (i, score(i))).max_by(|a, b| a.1.total_cmp(&b.1))?;
    Some(winner.0 as f32 / features.fps)
}

fn keep(top: &mut [f32; 2], value: f32) {
    if value > top[0] {
        top[1] = top[0];
        top[0] = value;
    } else if value > top[1] {
        top[1] = value;
    }
}

static mut RESULT: [f32; 3] = [0.0; 3];

#[no_mangle]
pub extern "C" fn alloc(length: usize) -> *mut u8 {
    let mut buffer = Vec::<u8>::with_capacity(length);
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// 分析 `alloc` 出来并已写满的音频文件；返回 `[起点秒, 结束秒, 全长秒]` 的地址，认不出时返回 0。
///
/// # Safety
/// `pointer` 必须来自 `alloc(length)`，且只能使用一次。
#[no_mangle]
pub unsafe extern "C" fn analyze(pointer: *mut u8, length: usize) -> *const f32 {
    let data = Vec::from_raw_parts(pointer, length, length);
    let Some(features) = features(data) else { return std::ptr::null() };
    let Some(start) = pick(&features) else { return std::ptr::null() };
    RESULT = [start, start + WINDOW_SEC, features.seconds];
    &raw const RESULT as *const f32
}
