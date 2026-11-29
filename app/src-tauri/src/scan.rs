// Decode signature: on the player's tap, one grab of the area above the crosshair where the game
// draws the scan chips, and the signature read off it. Nothing runs before or after the tap.
//
// The reader follows SC Signature (github.com/loggood22/sc-signature, MIT, see NOTICE in
// data/README.md): glyph ink is a thin stroke brighter than both its sides, each glyph is scaled
// to 16 x 16 and matched against real HUD glyphs and glyphs of similar fonts (data/digits.bin,
// converted from its digits_game.npz and a sample of digits_model.npz), the chip's icon against
// its real icon templates (data/icons.bin). Several binarizations vote; a number needs two
// agreeing votes and must be an exact multiple from the signature table, or the result is
// "not read". A wrong number would be shown as a fact, so the reader never guesses.
use serde::Serialize;

/// Where the chips usually are, in shares of the game window's height around its centre (SC
/// Signature's default region: 0.60 H wide, 0.085 H high, its top 0.215 H above the centre).
pub const STRIP: (f32, f32, f32, f32) = (-0.30, -0.215, 0.60, 0.085);
/// What one tap grabs: the strip and the central area around it. Some cockpits draw the number
/// lower: MiningOverlay's calibrations put it 0.09 to 0.13 H above the centre in a Prospector and
/// a Golem at 1440p. The band is read only when the strip has no answer.
pub const BAND: (f32, f32, f32, f32) = (-0.40, -0.32, 0.80, 0.30);

const SIDE: usize = 16;
const ASPECT: usize = 6;
const DIM: usize = SIDE * SIDE + ASPECT;
/// Features are stored as bytes: value × 512 (features stay below 0.5).
const QUANT: f32 = 512.0;
const MAX_DIGIT_DISTANCE: f32 = 0.9;
const MIN_DIGIT_CONF: f32 = 0.65;
const MAX_ICON_DISTANCE: f32 = 0.6;

/// An RGB picture, rows top to bottom.
pub struct Img {
    pub w: usize,
    pub h: usize,
    pub px: Vec<[u8; 3]>,
}


/// One rock or object's signature; a cluster of N reads N times it. Values agree across
/// SCMINER's mineral directory, the Citizen Starter Guide's material finder, Diftic's
/// SignatureValue.md and GrimHEX's radar signatures (as gathered by SC Signature, checked
/// 2026-11-28). Kind: "ship" minerals, "ground" deposits (size only), "salvage" objects.
pub const TABLE: &[(&str, &str, u32)] = &[
    ("Quantainium", "ship", 3170),
    ("Stileron", "ship", 3185),
    ("Savrilium", "ship", 3200),
    ("Ouratite", "ship", 3370),
    ("Riccite", "ship", 3385),
    ("Lindinium", "ship", 3400),
    ("Beryl", "ship", 3540),
    ("Taranite", "ship", 3555),
    ("Borase", "ship", 3570),
    ("Gold", "ship", 3585),
    ("Bexalite", "ship", 3600),
    ("Laranite", "ship", 3825),
    ("Aslarite", "ship", 3840),
    ("Titanium", "ship", 3855),
    ("Tungsten", "ship", 3870),
    ("Agricium", "ship", 3885),
    ("Torite", "ship", 3900),
    ("Hephaestanite", "ship", 4180),
    ("Tin", "ship", 4195),
    ("Quartz", "ship", 4210),
    ("Corundum", "ship", 4225),
    ("Copper", "ship", 4240),
    ("Silicon", "ship", 4255),
    ("Iron", "ship", 4270),
    ("Aluminium", "ship", 4285),
    ("Ice", "ship", 4300),
    ("ROC deposit", "ground", 4000),
    ("Hand deposit", "ground", 3000),
    ("Salvage panel", "salvage", 2000),
    ("Wreck debris S", "salvage", 1700),
    ("Wreck debris M", "salvage", 1850),
    ("Wreck debris L", "salvage", 2400),
    ("Wreck debris capital", "salvage", 3000),
];
/// The largest count a reading is matched to.
pub const MAX_COUNT: u32 = 20;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Fit {
    pub name: &'static str,
    pub kind: &'static str,
    pub count: u32,
    pub each: u32,
}

/// Every exact "count × one object" answer for a signature.
pub fn fits(value: u32) -> Vec<Fit> {
    TABLE
        .iter()
        .filter(|(_, _, b)| value.is_multiple_of(*b) && (1..=MAX_COUNT).contains(&(value / b)))
        .map(|&(name, kind, each)| Fit { name, kind, count: value / each, each })
        .collect()
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Outcome {
    /// One number, read the same by at least two binarizations.
    Value { value: u32, ms: u32 },
    /// Nothing that looks like a scan chip.
    None { ms: u32 },
    /// Something there, but no number two readings agree on (or no table value).
    Unsure { ms: u32 },
    /// No game window to read.
    NoGame,
}

struct Sample {
    label: u8,
    weight: f32,
    x: [f32; DIM],
    sq: f32,
}

fn load(bytes: &[u8]) -> Vec<Sample> {
    let n = u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
    let mut out = Vec::with_capacity(n);
    let mut p = 4;
    for _ in 0..n {
        let label = bytes[p];
        let weight = bytes[p + 1] as f32;
        let mut x = [0f32; DIM];
        for (i, v) in bytes[p + 2..p + 2 + DIM].iter().enumerate() {
            x[i] = *v as f32 / QUANT;
        }
        let sq = x.iter().map(|v| v * v).sum();
        out.push(Sample { label, weight, x, sq });
        p += 2 + DIM;
    }
    out
}

fn digits() -> &'static [Sample] {
    static D: std::sync::OnceLock<Vec<Sample>> = std::sync::OnceLock::new();
    D.get_or_init(|| load(include_bytes!("../data/digits.bin")))
}

fn icons() -> &'static [Sample] {
    static D: std::sync::OnceLock<Vec<Sample>> = std::sync::OnceLock::new();
    D.get_or_init(|| load(include_bytes!("../data/icons.bin")))
}

fn dist(a: &[f32; DIM], b: &Sample) -> f32 {
    let dot: f32 = a.iter().zip(b.x.iter()).map(|(x, y)| x * y).sum();
    let aa: f32 = a.iter().map(|v| v * v).sum();
    (aa + b.sq - 2.0 * dot).max(0.0).sqrt()
}

/// (digit, confidence 0..1, nearest distance): the 7 nearest glyphs vote, weighted by closeness.
fn classify(f: &[f32; DIM]) -> (u8, f32, f32) {
    let mut d: Vec<(f32, &Sample)> = digits().iter().map(|s| (dist(f, s), s)).collect();
    let k = 7.min(d.len());
    d.select_nth_unstable_by(k - 1, |a, b| a.0.total_cmp(&b.0));
    let mut scores = [0f32; 10];
    let mut near = f32::MAX;
    for (dd, s) in &d[..k] {
        scores[s.label as usize] += s.weight / (dd + 1e-3);
        near = near.min(*dd);
    }
    let mut order: Vec<usize> = (0..10).collect();
    order.sort_by(|a, b| scores[*b].total_cmp(&scores[*a]));
    let (best, second) = (scores[order[0]], scores[order[1]]);
    (order[0] as u8, (best - second) / (best + 1e-9), near)
}

/// The nearest icon kind (0 scan pin, 1 IR, 2 EM, 3 CS) when it is close enough.
fn icon_kind(f: &[f32; DIM]) -> Option<u8> {
    icons().iter().map(|s| (dist(f, s), s.label)).min_by(|a, b| a.0.total_cmp(&b.0)).filter(|(d, _)| *d < MAX_ICON_DISTANCE).map(|(_, l)| l)
}

/// A binary mask, row-major.
struct Mask {
    w: usize,
    h: usize,
    m: Vec<bool>,
}

impl Mask {
    fn at(&self, x: usize, y: usize) -> bool {
        self.m[y * self.w + x]
    }
}

#[derive(Clone, Copy, Debug)]
struct Comp {
    x0: usize,
    y0: usize,
    x1: usize,
    y1: usize,
    area: usize,
}

impl Comp {
    fn h(&self) -> usize { self.y1 - self.y0 }
    fn w(&self) -> usize { self.x1 - self.x0 }
    fn cy(&self) -> f32 { (self.y0 + self.y1) as f32 / 2.0 }
}

/// Connected pieces (8 neighbours) of a mask, by a plain flood fill over a visited map.
fn components(mk: &Mask) -> Vec<Comp> {
    let mut seen = vec![false; mk.m.len()];
    let mut out = Vec::new();
    let mut stack = Vec::new();
    for start in 0..mk.m.len() {
        if !mk.m[start] || seen[start] {
            continue;
        }
        seen[start] = true;
        stack.push(start);
        let (mut c, mut area) = (Comp { x0: usize::MAX, y0: usize::MAX, x1: 0, y1: 0, area: 0 }, 0);
        while let Some(i) = stack.pop() {
            let (x, y) = (i % mk.w, i / mk.w);
            area += 1;
            c.x0 = c.x0.min(x);
            c.y0 = c.y0.min(y);
            c.x1 = c.x1.max(x + 1);
            c.y1 = c.y1.max(y + 1);
            for dy in -1i32..=1 {
                for dx in -1i32..=1 {
                    let (nx, ny) = (x as i32 + dx, y as i32 + dy);
                    if nx < 0 || ny < 0 || nx >= mk.w as i32 || ny >= mk.h as i32 {
                        continue;
                    }
                    let j = ny as usize * mk.w + nx as usize;
                    if mk.m[j] && !seen[j] {
                        seen[j] = true;
                        stack.push(j);
                    }
                }
            }
        }
        c.area = area;
        out.push(c);
    }
    out
}

fn luma(img: &Img) -> Vec<i16> {
    img.px.iter().map(|p| ((299 * p[0] as i32 + 587 * p[1] as i32 + 114 * p[2] as i32) / 1000) as i16).collect()
}

/// Glyph ink: a pixel brighter by `floor` than something within `r` pixels on BOTH its sides,
/// left and right or above and below. The edge of a bright background has the dark chip on one
/// side only, so it is not ink. Works for any HUD colour: brightness only.
fn stroke_ink(l: &[i16], w: usize, h: usize, r: usize, floor: i16) -> Mask {
    let side_min = |x: usize, y: usize, dx: i32, dy: i32| -> i16 {
        let mut m = i16::MAX;
        for k in 1..=r as i32 {
            let (nx, ny) = (x as i32 + dx * k, y as i32 + dy * k);
            let (nx, ny) = (nx.clamp(0, w as i32 - 1) as usize, ny.clamp(0, h as i32 - 1) as usize);
            m = m.min(l[ny * w + nx]);
        }
        m
    };
    let mut m = vec![false; w * h];
    for y in 0..h {
        for x in 0..w {
            let lim = l[y * w + x] - floor;
            let horiz = side_min(x, y, -1, 0) <= lim && side_min(x, y, 1, 0) <= lim;
            m[y * w + x] = horiz || (side_min(x, y, 0, -1) <= lim && side_min(x, y, 0, 1) <= lim);
        }
    }
    Mask { w, h, m }
}

/// The pixels of a bright violet icon (hue 240-290, as the scan chips draw them).
fn violet(img: &Img, x: usize, y: usize) -> bool {
    let [r, g, b] = img.px[y * img.w + x].map(|v| v as f32);
    let (mx, mn) = (r.max(g).max(b), r.min(g).min(b));
    if mx < 170.0 || mx - mn < 0.15 * mx || mx != b {
        return false;
    }
    let hue = ((r - g) / (mx - mn) + 4.0) * 60.0;
    (240.0..=290.0).contains(&hue)
}

/// One output pixel's weights for a resample from `n_in` to `n_out` (PIL's bilinear: a triangle
/// widened by the scale when shrinking).
fn weights(n_in: usize, n_out: usize) -> Vec<(usize, Vec<f32>)> {
    let scale = n_in as f32 / n_out as f32;
    let support = scale.max(1.0);
    (0..n_out)
        .map(|o| {
            let centre = (o as f32 + 0.5) * scale;
            let lo = ((centre - support).floor().max(0.0)) as usize;
            let hi = ((centre + support).ceil() as usize).min(n_in);
            let mut ws: Vec<f32> = (lo..hi).map(|i| (1.0 - ((i as f32 + 0.5 - centre) / support).abs()).max(0.0)).collect();
            let s: f32 = ws.iter().sum();
            if s > 0.0 {
                ws.iter_mut().for_each(|v| *v /= s);
            }
            (lo, ws)
        })
        .collect()
}

/// A glyph's features: scaled to 16 high (width kept in proportion, at most 16), centred,
/// unit length, then six slots for its width / height.
fn features(get: impl Fn(usize, usize) -> bool, w: usize, h: usize) -> [f32; DIM] {
    let nw = ((w as f32 * SIDE as f32 / h.max(1) as f32).round() as usize).clamp(1, SIDE);
    let (wx, wy) = (weights(w, nw), weights(h, SIDE));
    let mut f = [0f32; DIM];
    let off = (SIDE - nw) / 2;
    for (oy, (ly, wsy)) in wy.iter().enumerate() {
        for (ox, (lx, wsx)) in wx.iter().enumerate() {
            let mut v = 0.0;
            for (j, a) in wsy.iter().enumerate() {
                for (i, b) in wsx.iter().enumerate() {
                    if get(lx + i, ly + j) {
                        v += a * b;
                    }
                }
            }
            f[oy * SIDE + off + ox] = v;
        }
    }
    let n = f[..SIDE * SIDE].iter().map(|v| v * v).sum::<f32>().sqrt();
    if n > 0.0 {
        f[..SIDE * SIDE].iter_mut().for_each(|v| *v /= n);
    }
    let aspect = (w as f32 / h.max(1) as f32).min(1.5) * 0.25;
    f[SIDE * SIDE..].iter_mut().for_each(|v| *v = aspect);
    f
}

/// Text rows: pieces of about the same height on one line, close together, left to right.
fn rows(comps: &[Comp], min_h: usize, max_h: usize) -> Vec<Vec<Comp>> {
    let mut tall: Vec<Comp> = comps.iter().copied().filter(|c| c.h() >= min_h && c.h() <= max_h && c.w() <= 2 * c.h()).collect();
    tall.sort_by_key(|c| c.x0);
    let mut out: Vec<Vec<Comp>> = Vec::new();
    for c in tall {
        let home = out.iter_mut().find(|r| {
            let last = r.last().unwrap();
            let h = last.h().max(c.h()) as f32;
            (last.cy() - c.cy()).abs() < 0.3 * h && (c.x0 as f32) - (last.x1 as f32) < 1.2 * h && c.x0 + 1 >= last.x1
        });
        match home {
            Some(r) => r.push(c),
            None => out.push(vec![c]),
        }
    }
    out.retain(|r| r.len() >= 4);
    out
}

/// One binarization's reading of every scan chip it finds: (number, its x centre).
fn read_pass(img: &Img, l: &[i16], r: usize, floor: i16, min_h: usize, max_h: usize) -> (Vec<(u32, usize)>, bool) {
    let ink = stroke_ink(l, img.w, img.h, r, floor);
    let comps = components(&ink);
    let mut found = Vec::new();
    let mut saw_row = false;
    for row in rows(&comps, min_h, max_h) {
        saw_row = true;
        let hmax = row.iter().map(|c| c.h()).max().unwrap_or(0);
        // The icon: violet pixels at the row's left, else the first piece.
        let first = row[0];
        let (ix0, ix1) = (first.x0, first.x1);
        let has_violet = (first.y0..first.y1).any(|y| (ix0..ix1).any(|x| violet(img, x, y)));
        let icon_f = if has_violet {
            features(|x, y| violet(img, ix0 + x, first.y0 + y), ix1 - ix0, first.h())
        } else {
            features(|x, y| ink.at(ix0 + x, first.y0 + y), first.w(), first.h())
        };
        let icon = icon_kind(&icon_f);
        if icon.is_some_and(|k| k != 0) {
            continue; // IR, EM or CS: the target's emissions, not the scan signature
        }
        // Digits: the full-height pieces after the icon (the thousands comma is short and skipped).
        let glyphs: Vec<&Comp> = row[1..].iter().filter(|c| c.h() as f32 >= 0.7 * hmax as f32).collect();
        if !(3..=6).contains(&glyphs.len()) {
            continue;
        }
        let mut text = String::new();
        let mut ok = true;
        for c in &glyphs {
            let f = features(|x, y| ink.at(c.x0 + x, c.y0 + y), c.w(), c.h());
            let (d, conf, near) = classify(&f);
            if near > MAX_DIGIT_DISTANCE || conf < MIN_DIGIT_CONF {
                ok = false;
                break;
            }
            text.push((b'0' + d) as char);
        }
        if !ok || text.starts_with('0') {
            continue;
        }
        if icon.is_none() && glyphs.len() < 4 {
            continue; // no known icon and a short number: HUD text, not a chip
        }
        if let Ok(v) = text.parse() {
            found.push((v, (first.x0 + row.last().unwrap().x1) / 2));
        }
    }
    (found, saw_row)
}

/// Reads the scan signature in a captured strip. `plausible` says whether a number is an exact
/// multiple from the signature table; a reading that is not is never shown.
pub fn read(img: &Img, screen_h: usize, plausible: impl Fn(u32) -> bool) -> Outcome {
    let t = std::time::Instant::now();
    let ms = || t.elapsed().as_millis() as u32;
    if img.w < 8 || img.h < 8 {
        return Outcome::None { ms: ms() };
    }
    let l = luma(img);
    // Digits are about 0.9 % of the screen height (13 px at 1440p); allow 0.5 to 2 %.
    let min_h = ((screen_h as f32 * 0.005) as usize).max(6);
    let max_h = ((screen_h as f32 * 0.02) as usize).max(min_h + 4);
    let r = ((4.0 * screen_h as f32 / 1440.0).round() as usize).max(2);
    let mut votes: Vec<(u32, u32)> = Vec::new();
    let mut saw = false;
    for floor in [30, 45, 60] {
        let (found, any) = read_pass(img, &l, r, floor, min_h, max_h);
        saw |= any;
        let mut seen_here = Vec::new();
        for (v, _) in found {
            if seen_here.contains(&v) {
                continue;
            }
            seen_here.push(v);
            match votes.iter_mut().find(|(x, _)| *x == v) {
                Some(e) => e.1 += 1,
                None => votes.push((v, 1)),
            }
        }
    }
    votes.retain(|(v, n)| *n >= 2 && plausible(*v));
    match votes.as_slice() {
        [(v, _)] => Outcome::Value { value: *v, ms: ms() },
        [] if !saw => Outcome::None { ms: ms() },
        _ => Outcome::Unsure { ms: ms() },
    }
}

/// The strip to grab inside a window's client area: (x, y, w, h).
pub fn strip(cw: i32, ch: i32) -> (i32, i32, i32, i32) {
    area(cw, ch, STRIP)
}

/// The band one tap grabs, in client pixels: (x, y, w, h).
pub fn band(cw: i32, ch: i32) -> (i32, i32, i32, i32) {
    area(cw, ch, BAND)
}

/// Reads a grabbed band: the usual strip first, then the whole band when the strip has no value.
pub fn read_band(img: &Img, cw: i32, ch: i32, plausible: impl Fn(u32) -> bool) -> Outcome {
    let t = std::time::Instant::now();
    let (bx, by, ..) = band(cw, ch);
    let (sx, sy, sw, sh) = strip(cw, ch);
    let (ox, oy) = ((sx - bx).max(0) as usize, (sy - by).max(0) as usize);
    let (w, h) = ((sw as usize).min(img.w.saturating_sub(ox)), (sh as usize).min(img.h.saturating_sub(oy)));
    let mut px = Vec::with_capacity(w * h);
    for y in oy..oy + h {
        px.extend_from_slice(&img.px[y * img.w + ox..y * img.w + ox + w]);
    }
    let first = read(&Img { w, h, px }, ch as usize, &plausible);
    if matches!(first, Outcome::Value { .. }) {
        return first;
    }
    let ms = t.elapsed().as_millis() as u32;
    match read(img, ch as usize, &plausible) {
        Outcome::Value { value, .. } => Outcome::Value { value, ms: t.elapsed().as_millis() as u32 },
        // Something there that could not be agreed on beats nothing.
        _ if matches!(first, Outcome::Unsure { .. }) => Outcome::Unsure { ms },
        Outcome::Unsure { .. } => Outcome::Unsure { ms: t.elapsed().as_millis() as u32 },
        _ => Outcome::None { ms: t.elapsed().as_millis() as u32 },
    }
}

fn area(cw: i32, ch: i32, a: (f32, f32, f32, f32)) -> (i32, i32, i32, i32) {
    let h = ch as f32;
    let (dx, dy, w, hh) = a;
    let x = (cw as f32 / 2.0 + dx * h).max(0.0);
    let y = (ch as f32 / 2.0 + dy * h).max(0.0);
    let w = (w * h).min(cw as f32 - x);
    (x as i32, y as i32, w as i32, (hh * h) as i32)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Paints the glyph of a stored sample back into a picture (16 x 16, scaled up), so the
    /// reader sees glyphs of the real HUD font without any screenshot in the repository.
    fn paint(img: &mut Img, s: &Sample, x0: usize, y0: usize, k: usize, colour: [u8; 3]) {
        let w = (s.x[SIDE * SIDE] / 0.25 * SIDE as f32).round() as usize;
        let off = (SIDE - w.min(SIDE)) / 2;
        for y in 0..SIDE {
            for x in 0..SIDE {
                if s.x[y * SIDE + x] > 0.04 {
                    for j in 0..k {
                        for i in 0..k {
                            let (px, py) = (x0 + (x - off.min(x)) * k + i, y0 + y * k + j);
                            if px < img.w && py < img.h {
                                img.px[py * img.w + px] = colour;
                            }
                        }
                    }
                }
            }
        }
    }

    fn glyph(d: u8) -> &'static Sample {
        // The real HUD glyphs (weight 3) first, then the font samples.
        digits().iter().filter(|s| s.label == d).max_by(|a, b| a.weight.total_cmp(&b.weight)).unwrap()
    }

    fn chip(value: &str, bg: [u8; 3], ink: [u8; 3]) -> Img {
        let (w, h) = (900, 120);
        let mut img = Img { w, h, px: vec![[20, 24, 30]; w * h] };
        for y in 48..72 {
            for x in 300..300 + 30 + 18 * value.len() {
                img.px[y * w + x] = bg;
            }
        }
        let pin = icons().iter().find(|s| s.label == 0).unwrap();
        paint(&mut img, pin, 304, 52, 1, [200, 170, 255]);
        for (i, ch) in value.bytes().enumerate() {
            paint(&mut img, glyph(ch - b'0'), 326 + i * 18, 52, 1, ink);
        }
        img
    }

    #[test]
    fn data_loads() {
        assert_eq!(digits().len(), 605);
        assert_eq!(icons().len(), 25);
        assert!(icons().iter().any(|s| s.label == 0));
    }

    #[test]
    fn glyphs_classify_as_themselves() {
        for s in digits().iter().filter(|s| s.weight > 1.0) {
            assert_eq!(classify(&s.x).0, s.label);
        }
    }

    #[test]
    fn reads_a_chip_in_any_colour() {
        let table = |v: u32| v.is_multiple_of(4270) || v.is_multiple_of(3170);
        for (bg, ink) in [([80, 104, 176], [255, 255, 255]), ([40, 90, 60], [230, 255, 230]), ([120, 80, 30], [255, 240, 200])] {
            let img = chip("12810", bg, ink);
            assert!(matches!(read(&img, 1440, table), Outcome::Value { value: 12810, .. }), "chip on {bg:?}");
        }
    }

    #[test]
    fn a_number_not_in_the_table_is_never_shown() {
        let img = chip("12811", [80, 104, 176], [255, 255, 255]);
        assert!(matches!(read(&img, 1440, |v| v.is_multiple_of(4270)), Outcome::Unsure { .. }));
    }

    #[test]
    fn nothing_on_screen_is_none() {
        let img = Img { w: 900, h: 120, px: vec![[10, 12, 14]; 900 * 120] };
        assert!(matches!(read(&img, 1440, |_| true), Outcome::None { .. }));
    }

    #[test]
    fn fits_are_exact_multiples() {
        assert_eq!(fits(12810), vec![Fit { name: "Iron", kind: "ship", count: 3, each: 4270 }]);
        assert_eq!(fits(19200).iter().filter(|f| f.kind == "ship").count(), 2);
        assert!(fits(12811).is_empty());
    }

    #[test]
    fn strip_sits_above_the_centre() {
        assert_eq!(strip(2560, 1440), (848, 410, 864, 122));
        assert_eq!(band(2560, 1440), (704, 259, 1152, 432));
    }

    /// A band at 1440p with one chip at (x, y) in band pixels.
    fn band_with_chip(x: usize, y: usize) -> Img {
        let c = chip("12810", [80, 104, 176], [255, 255, 255]);
        let (w, h) = (1152, 432);
        let mut img = Img { w, h, px: vec![[20, 24, 30]; w * h] };
        for cy in 0..c.h {
            for cx in 0..c.w.min(w - x) {
                if y + cy < h {
                    img.px[(y + cy) * w + x + cx] = c.px[cy * c.w + cx];
                }
            }
        }
        img
    }

    #[test]
    fn a_lower_chip_is_found_in_the_band() {
        let table = |v: u32| v.is_multiple_of(4270);
        // In the strip (band rows 151 to 273).
        assert!(matches!(read_band(&band_with_chip(0, 160), 2560, 1440, table), Outcome::Value { value: 12810, .. }));
        // Below it, where a Prospector draws it (0.11 H above the centre: band row 302).
        assert!(matches!(read_band(&band_with_chip(0, 250), 2560, 1440, table), Outcome::Value { value: 12810, .. }));
        assert!(matches!(read_band(&Img { w: 1152, h: 432, px: vec![[10, 12, 14]; 1152 * 432] }, 2560, 1440, table), Outcome::None { .. }));
    }
}
