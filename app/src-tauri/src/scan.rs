// Decode signature: on the player's tap, one grab of the area around the crosshair where the game
// draws the scan chip, and the signature read off it. Nothing runs before or after the tap.
//
// Finding the number is ours: small bright strokes (what a 5 x 5 opening takes away from the
// picture) make up lines of text, and a line one to three digits, a comma and three digits wide
// is cut out. Reading it is the text recognition Windows has built in (win.rs), given each cut
// three ways. A number counts when two of the three agree and it is an exact multiple from the
// signature table (from SC Signature, github.com/loggood22/sc-signature, MIT: NOTICE in
// data/README.md); of several, the one nearest the crosshair. A wrong number would be shown as
// a fact, so the reader never guesses: anything less is "not read".
use serde::Serialize;

/// What one tap grabs, in shares of the game window's height around its centre: the chip is a
/// label beside the rock it names, so it moves with the rock; most sit 0.1 to 0.25 H above
/// the crosshair (SC Signature's region and MiningOverlay's Prospector and Golem calibrations).
pub const BAND: (f32, f32, f32, f32) = (-0.40, -0.32, 0.80, 0.30);

/// An RGB picture, rows top to bottom.
pub struct Img {
    pub w: usize,
    pub h: usize,
    pub px: Vec<[u8; 3]>,
}

/// A grey picture, rows top to bottom: what the text recogniser is given.
pub struct Gray {
    pub w: usize,
    pub h: usize,
    pub px: Vec<u8>,
}

/// A line of text the recogniser found: its vertical middle in the picture, and its text.
pub type Line = (f32, String);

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
    /// One number, read the same by at least two of the looks at it.
    Value { value: u32, ms: u32 },
    /// No number in the area.
    None { ms: u32 },
    /// A number there, but no reading two looks agree on (or no table value).
    Unsure { ms: u32 },
    /// No game window to read.
    NoGame,
}

fn luma(img: &Img) -> Vec<u8> {
    img.px.iter().map(|p| ((299 * p[0] as u32 + 587 * p[1] as u32 + 114 * p[2] as u32) / 1000) as u8).collect()
}

/// The lowest (or highest) value within k pixels, across then down.
fn spread(src: &[u8], w: usize, h: usize, k: usize, high: bool) -> Vec<u8> {
    let r = k / 2;
    let pick = |a: u8, b: u8| if high { a.max(b) } else { a.min(b) };
    let mut across = vec![0u8; w * h];
    for y in 0..h {
        let row = &src[y * w..y * w + w];
        for x in 0..w {
            across[y * w + x] = row[x.saturating_sub(r)..(x + r + 1).min(w)].iter().copied().reduce(pick).unwrap_or(0);
        }
    }
    let mut out = vec![0u8; w * h];
    for x in 0..w {
        for y in 0..h {
            out[y * w + x] = (y.saturating_sub(r)..(y + r + 1).min(h)).map(|j| across[j * w + x]).reduce(pick).unwrap_or(0);
        }
    }
    out
}

/// The thin bright strokes: what an opening k pixels wide takes away. Flat bright areas and
/// edges stay out, whatever the HUD colour.
fn strokes(l: &[u8], w: usize, h: usize, k: usize) -> Vec<u8> {
    let open = spread(&spread(l, w, h, k, false), w, h, k, true);
    l.iter().zip(&open).map(|(a, b)| a.saturating_sub(*b)).collect()
}

#[derive(Clone, Copy, Debug)]
struct Comp {
    x0: usize,
    y0: usize,
    x1: usize,
    y1: usize,
}

impl Comp {
    fn h(&self) -> usize { self.y1 - self.y0 }
    fn w(&self) -> usize { self.x1 - self.x0 }
    fn cy(&self) -> f32 { (self.y0 + self.y1) as f32 / 2.0 }
}

/// Connected pieces (8 neighbours) of a mask, by a plain flood fill over a visited map.
fn components(m: &[bool], w: usize, h: usize) -> Vec<Comp> {
    let mut seen = vec![false; m.len()];
    let mut out = Vec::new();
    let mut stack = Vec::new();
    for start in 0..m.len() {
        if !m[start] || seen[start] {
            continue;
        }
        seen[start] = true;
        stack.push(start);
        let mut c = Comp { x0: usize::MAX, y0: usize::MAX, x1: 0, y1: 0 };
        while let Some(i) = stack.pop() {
            let (x, y) = (i % w, i / w);
            c.x0 = c.x0.min(x);
            c.y0 = c.y0.min(y);
            c.x1 = c.x1.max(x + 1);
            c.y1 = c.y1.max(y + 1);
            for (dx, dy) in [(-1i32, -1i32), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1)] {
                let (nx, ny) = (x as i32 + dx, y as i32 + dy);
                if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 {
                    continue;
                }
                let j = ny as usize * w + nx as usize;
                if m[j] && !seen[j] {
                    seen[j] = true;
                    stack.push(j);
                }
            }
        }
        out.push(c);
    }
    out
}

fn median(mut v: Vec<usize>) -> usize {
    v.sort_unstable();
    v[v.len() / 2]
}

/// A box around a line of small text: x0, y0, x1, y1, and the text's height.
type Cut = [usize; 5];

/// Boxes around every short line of small bright text in the picture, at three stroke floors.
fn cuts(st: &[u8], w: usize, h: usize, screen_h: usize) -> Vec<Cut> {
    let sh = screen_h as f32;
    // HUD digits are about 0.85 % of the window's height (12 px at 1440p).
    let hd = sh * 0.0085;
    let min_h = ((sh * 0.004) as usize).max(5);
    let max_h = ((sh * 0.02) as usize).max(min_h + 4);
    let mut out: Vec<Cut> = Vec::new();
    for floor in [30u8, 45, 60] {
        let m: Vec<bool> = st.iter().map(|&v| v > floor).collect();
        let mut comps: Vec<Comp> = components(&m, w, h).into_iter().filter(|c| (min_h..=max_h).contains(&c.h()) && c.w() <= 6 * c.h()).collect();
        comps.sort_by_key(|c| c.x0);
        // Pieces on one line: middles level, gaps under 1.6 digit heights.
        let mut root: Vec<usize> = (0..comps.len()).collect();
        fn find(root: &mut [usize], mut i: usize) -> usize {
            while root[i] != i {
                root[i] = root[root[i]];
                i = root[i];
            }
            i
        }
        for i in 0..comps.len() {
            for j in i + 1..comps.len() {
                if comps[j].x0 as f32 - comps[i].x1 as f32 > 1.6 * hd {
                    break;
                }
                if (comps[i].cy() - comps[j].cy()).abs() < 0.6 * hd {
                    let (a, b) = (find(&mut root, i), find(&mut root, j));
                    root[a] = b;
                }
            }
        }
        let mut lines: Vec<Vec<Comp>> = Vec::new();
        let mut at: Vec<usize> = vec![usize::MAX; comps.len()];
        for (i, c) in comps.iter().enumerate() {
            let r = find(&mut root, i);
            if at[r] == usize::MAX {
                at[r] = lines.len();
                lines.push(Vec::new());
            }
            lines[at[r]].push(*c);
        }
        for line in lines {
            let x0 = line.iter().map(|c| c.x0).min().unwrap_or(0);
            let x1 = line.iter().map(|c| c.x1).max().unwrap_or(0);
            let y0 = line.iter().map(|c| c.y0).min().unwrap_or(0);
            let y1 = (line.iter().map(|c| c.y1).max().unwrap_or(0) + 2).min(h);
            if ((x1 - x0) as f32) < 3.0 * hd {
                continue;
            }
            // Column runs of ink, split where a gap is wider than half a digit: an icon and
            // the number beside it come apart.
            let ink = |x: usize| (y0..y1).any(|y| m[y * w + x]);
            let mut runs: Vec<(usize, usize)> = Vec::new();
            let mut start = None;
            for x in x0..=x1 {
                match (x < x1 && ink(x), start) {
                    (true, None) => start = Some(x),
                    (false, Some(s)) => {
                        runs.push((s, x));
                        start = None;
                    }
                    _ => {}
                }
            }
            let mut groups: Vec<Vec<(usize, usize)>> = Vec::new();
            for r in runs {
                match groups.last_mut() {
                    Some(g) if (r.0 - g.last().unwrap().1) as f32 <= 0.45 * hd => g.push(r),
                    _ => groups.push(vec![r]),
                }
            }
            for g in groups {
                let spans: Vec<(usize, usize)> = g
                    .iter()
                    .map(|&(a, b)| {
                        let rows = (y0..y1).filter(|&y| (a..b).any(|x| m[y * w + x]));
                        let (t, bt) = rows.fold((usize::MAX, 0), |(t, bt), y| (t.min(y), bt.max(y + 1)));
                        (t, bt)
                    })
                    .collect();
                let tallest = spans.iter().map(|(t, b)| b - t).max().unwrap_or(0);
                let tall: Vec<&(usize, usize)> = spans.iter().filter(|(t, b)| (b - t) as f32 >= 0.7 * tallest as f32).collect();
                let top = median(tall.iter().map(|s| s.0).collect());
                let bot = median(tall.iter().map(|s| s.1).collect());
                let th = bot.saturating_sub(top);
                let (ca, cb) = (g[0].0, g.last().unwrap().1);
                // Four to six digits and a comma: wider than 1.8 digit heights (a condensed HUD font), narrower than 12.
                if th < min_h || ((cb - ca) as f32) < 1.8 * th as f32 || (cb - ca) > 12 * th {
                    continue;
                }
                let p = th / 2;
                let c = [ca.saturating_sub(p), top.saturating_sub(p), (cb + p).min(w), (bot + p).min(h), th];
                let overlap = |o: &Cut| {
                    let iw = c[2].min(o[2]).saturating_sub(c[0].max(o[0]));
                    let ih = c[3].min(o[3]).saturating_sub(c[1].max(o[1]));
                    let area = |b: &Cut| (b[2] - b[0]) * (b[3] - b[1]);
                    iw * ih * 2 > area(&c).min(area(o))
                };
                match out.iter_mut().find(|o| overlap(o)) {
                    Some(o) => *o = [o[0].min(c[0]), o[1].min(c[1]), o[2].max(c[2]), o[3].max(c[3]), o[4].max(c[4])],
                    None => out.push(c),
                }
            }
        }
    }
    out
}

/// The text height the recogniser is given, in pixels, for each of the three looks.
const LOOKS: [(bool, usize); 3] = [(true, 36), (true, 48), (false, 44)];
const GAP: usize = 40;

/// One sheet for the recogniser: every cut, at full contrast, dark on white, scaled up so its
/// text is `px` high, stacked with white between. Returns the sheet and each cut's rows in it.
fn sheet(src: &[u8], w: usize, cuts: &[Cut], px: usize) -> (Gray, Vec<(usize, usize)>) {
    let scaled: Vec<(usize, usize, f32)> = cuts
        .iter()
        .map(|c| {
            let k = px as f32 / c[4].max(1) as f32;
            (((c[2] - c[0]) as f32 * k) as usize, ((c[3] - c[1]) as f32 * k) as usize, k)
        })
        .collect();
    let sw = scaled.iter().map(|s| s.0).max().unwrap_or(0) + 2 * GAP;
    let shh = scaled.iter().map(|s| s.1 + GAP).sum::<usize>() + GAP;
    let mut g = Gray { w: sw, h: shh, px: vec![255; sw * shh] };
    let mut rows = Vec::new();
    let mut y = GAP;
    for (c, &(cw, ch, k)) in cuts.iter().zip(&scaled) {
        let at = |x: usize, y: usize| src[(c[1] + y) * w + c[0] + x] as f32;
        let (lo, hi) = (c[1]..c[3]).flat_map(|yy| (c[0]..c[2]).map(move |xx| src[yy * w + xx])).fold((255u8, 0u8), |(lo, hi), v| (lo.min(v), hi.max(v)));
        let span = (hi as f32 - lo as f32).max(1.0);
        let (iw, ih) = (c[2] - c[0], c[3] - c[1]);
        for oy in 0..ch {
            let fy = ((oy as f32 + 0.5) / k - 0.5).clamp(0.0, (ih - 1) as f32);
            let (y0, ty) = (fy as usize, fy.fract());
            let y1 = (y0 + 1).min(ih - 1);
            for ox in 0..cw {
                let fx = ((ox as f32 + 0.5) / k - 0.5).clamp(0.0, (iw - 1) as f32);
                let (x0, tx) = (fx as usize, fx.fract());
                let x1 = (x0 + 1).min(iw - 1);
                let v = (at(x0, y0) * (1.0 - tx) + at(x1, y0) * tx) * (1.0 - ty) + (at(x0, y1) * (1.0 - tx) + at(x1, y1) * tx) * ty;
                g.px[(y + oy) * sw + GAP + ox] = 255 - ((v - lo as f32) / span * 255.0).clamp(0.0, 255.0) as u8;
            }
        }
        rows.push((y, y + ch));
        y += ch + GAP;
    }
    (g, rows)
}

/// A recognised line as a signature: digits with one optional thousands comma (or the dot or
/// space some languages use, or the slash the recogniser sometimes sees in the HUD's slanted
/// comma), nothing else.
fn number(text: &str) -> Option<u32> {
    let t: String = text.chars().filter(|c| !c.is_whitespace()).map(|c| if c == '.' || c == '/' { ',' } else { c }).collect();
    // A stray mark at either end (the icon's edge, the chip's border) is not part of the number.
    let t = t.trim_matches(',');
    let (head, tail) = t.split_once(',').unwrap_or(("", t));
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    let ok = if head.is_empty() { (4..=6).contains(&tail.len()) } else { (1..=3).contains(&head.len()) && tail.len() == 3 };
    (ok && digits(head) && digits(tail) && !t.starts_with('0')).then(|| t.replace(',', "").parse().ok()).flatten()
}

/// Reads the signature in a grabbed band. `ocr` reads the lines of text in a picture (Windows'
/// own recogniser in the app); `plausible` says whether a number is an exact multiple from the
/// signature table. `centre`: where the crosshair is in the band.
pub fn read(img: &Img, screen_h: usize, centre: (f32, f32), ocr: &dyn Fn(&Gray) -> Vec<Line>, plausible: impl Fn(u32) -> bool) -> Outcome {
    let t = std::time::Instant::now();
    let ms = || t.elapsed().as_millis() as u32;
    if img.w < 16 || img.h < 16 {
        return Outcome::None { ms: ms() };
    }
    let l = luma(img);
    let k = (((5.0 * screen_h as f32 / 1440.0).round() as usize).max(3)) | 1;
    let st = strokes(&l, img.w, img.h, k);
    let mut found = cuts(&st, img.w, img.h, screen_h);
    // Nearest the crosshair first; a dozen at most.
    let d = |c: &Cut| ((c[0] + c[2]) as f32 / 2.0 - centre.0).hypot((c[1] + c[3]) as f32 / 2.0 - centre.1);
    found.sort_by(|a, b| d(a).total_cmp(&d(b)));
    found.truncate(12);
    if found.is_empty() {
        return Outcome::None { ms: ms() };
    }
    // votes[i]: each number read in cut i, and by how many looks.
    let mut votes: Vec<Vec<(u32, u32)>> = vec![Vec::new(); found.len()];
    let mut any_number = false;
    // The nearest cut holding a table value decides: its value when it is the only table value
    // read there and two looks agree on it; else nothing (a farther chip never stands in).
    let decide = |votes: &[Vec<(u32, u32)>]| -> Option<Option<u32>> {
        votes.iter().find_map(|vs| {
            let table: Vec<&(u32, u32)> = vs.iter().filter(|(v, _)| plausible(*v)).collect();
            match table.as_slice() {
                [] => None,
                [(v, n)] if *n >= 2 => Some(Some(*v)),
                _ => Some(None),
            }
        })
    };
    for (look, (strokes_only, px)) in LOOKS.into_iter().enumerate() {
        let (g, rows) = sheet(if strokes_only { &st } else { &l }, img.w, &found, px);
        let mut this_look: Vec<(usize, u32)> = Vec::new();
        for (y, text) in ocr(&g) {
            let (Some(i), Some(v)) = (rows.iter().position(|&(a, b)| (a as f32..b as f32).contains(&y)), number(&text)) else { continue };
            any_number = true;
            if !this_look.contains(&(i, v)) {
                this_look.push((i, v));
            }
        }
        for (i, v) in this_look {
            match votes[i].iter_mut().find(|(x, _)| *x == v) {
                Some(e) => e.1 += 1,
                None => votes[i].push((v, 1)),
            }
        }
        // The first two looks agreeing is enough: the third is only asked when they don't.
        if look == 1 {
            if let Some(Some(value)) = decide(&votes) {
                return Outcome::Value { value, ms: ms() };
            }
        }
    }
    match decide(&votes) {
        Some(Some(value)) => Outcome::Value { value, ms: ms() },
        _ if any_number => Outcome::Unsure { ms: ms() },
        _ => Outcome::None { ms: ms() },
    }
}

/// The band one tap grabs, in client pixels: (x, y, w, h).
pub fn band(cw: i32, ch: i32) -> (i32, i32, i32, i32) {
    area(cw, ch, BAND)
}

/// Reads a grabbed band of a game window `cw` x `ch`.
pub fn read_band(img: &Img, cw: i32, ch: i32, ocr: &dyn Fn(&Gray) -> Vec<Line>, plausible: impl Fn(u32) -> bool) -> Outcome {
    let (bx, by, ..) = band(cw, ch);
    let centre = (cw as f32 / 2.0 - bx as f32, ch as f32 / 2.0 - by as f32);
    read(img, ch as usize, centre, ocr, plausible)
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
    use std::cell::Cell;

    /// Segments of a plain 7 x 12 digit: top, upper left, upper right, middle, lower left,
    /// lower right, bottom.
    const SEGS: [u8; 10] = [0b1110111, 0b0100100, 0b1011101, 0b1101101, 0b0101110, 0b1101011, 0b1111011, 0b0100101, 0b1111111, 0b1101111];

    fn fill(img: &mut Img, x0: usize, y0: usize, w: usize, h: usize, c: [u8; 3]) {
        for y in y0..y0 + h {
            for x in x0..x0 + w {
                img.px[y * img.w + x] = c;
            }
        }
    }

    /// A scan chip as the HUD draws it: a dim box, a pin, then the number in bright 2 px strokes.
    fn chip(img: &mut Img, x: usize, y: usize, text: &str, ink: [u8; 3]) {
        fill(img, x, y, 30 + 9 * text.len(), 24, [60, 70, 80]);
        fill(img, x + 6, y + 4, 8, 10, ink);
        fill(img, x + 9, y + 14, 2, 5, ink);
        let mut cx = x + 26;
        for ch in text.bytes() {
            if ch == b',' {
                fill(img, cx, y + 16, 2, 4, ink);
                cx += 5;
                continue;
            }
            let s = SEGS[(ch - b'0') as usize];
            let (x0, y0) = (cx, y + 6);
            if ch == b'1' {
                // As in the HUD font: a stem in the middle of its cell, with a flag.
                fill(img, x0 + 3, y0, 2, 12, ink);
                fill(img, x0 + 1, y0, 2, 2, ink);
                cx += 9;
                continue;
            }
            let on = |b: u8| s & (1 << (6 - b)) != 0;
            if on(0) { fill(img, x0, y0, 7, 2, ink) }
            if on(1) { fill(img, x0, y0, 2, 7, ink) }
            if on(2) { fill(img, x0 + 5, y0, 2, 7, ink) }
            if on(3) { fill(img, x0, y0 + 5, 7, 2, ink) }
            if on(4) { fill(img, x0, y0 + 5, 2, 7, ink) }
            if on(5) { fill(img, x0 + 5, y0 + 5, 2, 7, ink) }
            if on(6) { fill(img, x0, y0 + 10, 7, 2, ink) }
            cx += 9;
        }
    }

    /// A 1440p band (game window 2560 x 1440), dark, with chips.
    fn band_of(chips: &[(usize, usize, &str)]) -> Img {
        let (w, h) = (1152, 432);
        let mut img = Img { w, h, px: vec![[18, 22, 28]; w * h] };
        for &(x, y, t) in chips {
            chip(&mut img, x, y, t, [235, 240, 255]);
        }
        img
    }

    /// A stand-in recogniser: each band of dark rows in the sheet is a line, read as `say` gives
    /// for the line's width over its height (x 100) and the call's number.
    fn reader(say: impl Fn(usize, usize) -> String) -> impl Fn(&Gray) -> Vec<Line> {
        let calls = Cell::new(0);
        move |g: &Gray| {
            let n = calls.get();
            calls.set(n + 1);
            let dark = |y: usize| (0..g.w).filter(|&x| g.px[y * g.w + x] < 128).count();
            let mut out = Vec::new();
            let mut start = None;
            for y in 0..=g.h {
                match (y < g.h && dark(y) > 0, start) {
                    (true, None) => start = Some(y),
                    (false, Some(s)) => {
                        let width = (s..y).flat_map(|yy| (0..g.w).filter(move |&x| g.px[yy * g.w + x] < 128)).max().unwrap_or(0)
                            - (s..y).flat_map(|yy| (0..g.w).filter(move |&x| g.px[yy * g.w + x] < 128)).min().unwrap_or(0);
                        out.push(((s + y) as f32 / 2.0, say(width * 100 / (y - s), n)));
                        start = None;
                    }
                    _ => {}
                }
            }
            out
        }
    }

    const IRON: fn(u32) -> bool = |v| v.is_multiple_of(4270);

    #[test]
    fn reads_an_agreed_number_from_the_chip() {
        let img = band_of(&[(520, 150, "12,810")]);
        assert!(matches!(read_band(&img, 2560, 1440, &reader(|_, _| "12,810".into()), IRON), Outcome::Value { value: 12810, .. }));
        // In another HUD colour too: strokes, not colour, find it.
        let mut amber = band_of(&[]);
        chip(&mut amber, 520, 150, "12,810", [255, 170, 60]);
        assert!(matches!(read_band(&amber, 2560, 1440, &reader(|_, _| "12,810".into()), IRON), Outcome::Value { value: 12810, .. }));
    }

    #[test]
    fn a_number_not_in_the_table_is_never_shown() {
        let img = band_of(&[(520, 150, "12,811")]);
        assert!(matches!(read_band(&img, 2560, 1440, &reader(|_, _| "12,811".into()), IRON), Outcome::Unsure { .. }));
    }

    #[test]
    fn looks_that_disagree_are_not_read() {
        let img = band_of(&[(520, 150, "12,810")]);
        let say = |_: usize, n: usize| ["12,810", "12,870", "17,080"][n % 3].to_string();
        assert!(matches!(read_band(&img, 2560, 1440, &reader(say), |_| true), Outcome::Unsure { .. }));
    }

    #[test]
    fn two_agreeing_looks_are_enough() {
        let img = band_of(&[(520, 150, "12,810")]);
        let calls = Cell::new(0);
        let read = reader(|_, _| "12,810".into());
        let counted = |g: &Gray| {
            calls.set(calls.get() + 1);
            read(g)
        };
        assert!(matches!(read_band(&img, 2560, 1440, &counted, IRON), Outcome::Value { value: 12810, .. }));
        assert_eq!(calls.get(), 2);
    }

    #[test]
    fn the_chip_nearest_the_crosshair_wins() {
        // The crosshair is at (576, 461) in the band; the number with more digits is wider.
        let say = |w: usize, _: usize| if w > 310 { "21,425".into() } else { "3,385".into() };
        let near_wide = band_of(&[(540, 330, "21,425"), (100, 40, "3,385")]);
        assert!(matches!(read_band(&near_wide, 2560, 1440, &reader(say), |_| true), Outcome::Value { value: 21425, .. }));
        let near_narrow = band_of(&[(100, 40, "21,425"), (540, 330, "3,385")]);
        assert!(matches!(read_band(&near_narrow, 2560, 1440, &reader(say), |_| true), Outcome::Value { value: 3385, .. }));
    }

    #[test]
    fn nothing_on_screen_is_none() {
        let img = band_of(&[]);
        assert!(matches!(read_band(&img, 2560, 1440, &reader(|_, _| "12,810".into()), |_| true), Outcome::None { .. }));
        // Text that is no number (HUD words) is not a reading.
        let words = band_of(&[(520, 150, "12,810")]);
        assert!(matches!(read_band(&words, 2560, 1440, &reader(|_, _| "UNKNOWN".into()), |_| true), Outcome::None { .. }));
    }

    #[test]
    fn numbers_read_strictly() {
        assert_eq!(number("21,425"), Some(21425));
        assert_eq!(number("21.425"), Some(21425));
        assert_eq!(number("21 425"), Some(21425));
        assert_eq!(number("21/425"), Some(21425));
        assert_eq!(number(",10,800."), Some(10800));
        assert_eq!(number("7800"), Some(7800));
        for bad in ["2,1425", "021,425", "21,42", "1,2,345", "21,4S5", "21/+25", "8,eco", "425", ""] {
            assert_eq!(number(bad), None, "{bad}");
        }
    }

    #[test]
    fn fits_are_exact_multiples() {
        assert_eq!(fits(12810), vec![Fit { name: "Iron", kind: "ship", count: 3, each: 4270 }]);
        assert_eq!(fits(19200).iter().filter(|f| f.kind == "ship").count(), 2);
        assert!(fits(12811).is_empty());
    }

    #[test]
    fn the_band_is_around_the_crosshair() {
        assert_eq!(band(2560, 1440), (704, 259, 1152, 432));
    }
}
