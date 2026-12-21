//! The geometry kernels of movemode, compiled to WebAssembly.
//! `src/engine.ts` loads the .wasm and holds the same kernels in JavaScript as the fallback.
//! Every number is an `f64`, as in JavaScript, so both round alike and the tool gets the same answer from either.

// No standard library in the .wasm: no allocator, no I/O, a smaller file. Tests run natively and keep std.
#![cfg_attr(not(test), no_std)]

/// Floats per rect in the input buffer: left, top, right, bottom, then one value the kernel reads.
pub const STRIDE: usize = 5;
/// Rects the input buffer holds. A call with more reads only the first `CAPACITY`.
pub const CAPACITY: usize = 65_536;
/// Floats per axis in the snap output: candidate, edge, candidate's edge, at, from, till, by.
pub const AXIS: usize = 7;
/// Floats in the slot output: candidate (-1 if empty), domBefore, line x/y/w/h, squared distance.
pub const SLOT_OUT: usize = 7;
/// Floats in the resize output: mask, width/value, height, display width, display height.
pub const RESIZE_OUT: usize = 5;
/// Floats in the card placement input.
pub const PLACE_IN: usize = 20;
/// Floats in the card placement output: cx, cy, maxH, nx, ny, flags, mode.
pub const PLACE_OUT: usize = 7;
/// Snap flag: the candidate is the dragged element's parent or one of its descendants.
pub const HOME: u32 = 1;
/// Snap flag: the candidate is the dragged element's parent, which snaps from farther away.
pub const HOLDER: u32 = 2;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Limits {
    pub reach: f64,
    pub hold: f64,
    pub near: f64,
}

/// The alignment `snap` found on one axis. Edges count 0, 1, 2 for left, center, right (or top, middle, bottom).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Guide {
    pub to: usize,
    pub edge: usize,
    pub to_edge: usize,
    pub at: f64,
    pub from: f64,
    pub till: f64,
    pub by: f64,
    /// The squared distance between the two boxes.
    pub apart: f64,
}

/// The drop slot and insertion line `slot` chose inside a container.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DropSlot {
    /// Index of the closest flow child, or `-1` when the container has none.
    pub index: i32,
    pub dom_before: bool,
    pub line_x: f64,
    pub line_y: f64,
    pub line_w: f64,
    pub line_h: f64,
    /// Squared distance from the pointer (or drag lead past the last child) to the closest child.
    pub far_sq: f64,
}

/// Which rects the marquee fully encloses, in input order, as `boxSelect` decides.
/// A rect's fifth value is the index just past its last descendant among the rects, so an enclosed
/// rect claims its descendants and they are not listed. Writes the indices to `out`, returns how many.
pub fn enclosed(rects: &[f64], marquee: Bounds, out: &mut [u32]) -> usize {
    let mut found = 0;
    let mut until = 0.0;
    for (i, &[left, top, right, bottom, end]) in rects.as_chunks::<STRIDE>().0.iter().enumerate() {
        if left >= marquee.left
            && top >= marquee.top
            && right <= marquee.right
            && bottom <= marquee.bottom
            && i as f64 >= until
            && let Some(slot) = out.get_mut(found)
        {
            *slot = i as u32;
            found += 1;
            until = end;
        }
    }
    found
}

#[inline]
fn fmin(a: f64, b: f64) -> f64 {
    if a < b { a } else { b }
}

#[inline]
fn fmax(a: f64, b: f64) -> f64 {
    if a > b { a } else { b }
}

// The (mine, theirs) edge pairs `snapTo` compares, in its loop order: sides with sides, centers with centers.
const PAIRS: [(usize, usize); 5] = [(0, 0), (0, 2), (1, 1), (2, 0), (2, 2)];

#[inline]
fn lines(a: f64, b: f64) -> [f64; 3] {
    [a, (a + b) / 2.0, b]
}

#[allow(clippy::too_many_arguments)]
fn check_axis(
    best: &mut Option<Guide>,
    to: usize,
    mine: [f64; 3],
    theirs: [f64; 3],
    from: f64,
    till: f64,
    limit: f64,
    apart: f64,
) {
    for (edge, to_edge) in PAIRS {
        let at = theirs[to_edge];
        let by = at - mine[edge];
        let abs_by = by.abs();
        if abs_by > limit {
            continue;
        }
        let take = match *best {
            None => true,
            Some(lead) => {
                let lead_abs = lead.by.abs();
                abs_by < lead_abs - 0.5 || ((abs_by - lead_abs).abs() <= 0.5 && apart < lead.apart)
            }
        };
        if take {
            *best = Some(Guide { to, edge, to_edge, at, from, till, by, apart });
        }
    }
}

/// The best horizontal and vertical alignment of `dragged` to the candidates, as `snapTo` scores it.
/// A rect's fifth value holds the `HOME` and `HOLDER` flags. `None` means no guide on that axis.
pub fn snap(rects: &[f64], dragged: Bounds, limits: Limits) -> [Option<Guide>; 2] {
    let b = dragged;
    let near_sq = limits.near * limits.near;
    let max_limit = fmax(limits.hold, limits.reach);
    let mine_x = lines(b.left, b.right);
    let mine_y = lines(b.top, b.bottom);
    let mut best_x: Option<Guide> = None;
    let mut best_y: Option<Guide> = None;
    let mut x_locked = false;
    let mut y_locked = false;

    for (to, &[left, top, right, bottom, raw_flags]) in rects.as_chunks::<STRIDE>().0.iter().enumerate() {
        let gx = fmax(fmax(left - b.right, 0.0), b.left - right);
        let gy = fmax(fmax(top - b.bottom, 0.0), b.top - bottom);
        if (x_locked || gx > max_limit) && (y_locked || gy > max_limit) {
            continue;
        }
        let flags = raw_flags as u32;
        let limit = if flags & HOLDER != 0 { limits.hold } else { limits.reach };
        if (x_locked || gx > limit) && (y_locked || gy > limit) {
            continue;
        }
        let apart = gx * gx + gy * gy;
        if flags & HOME == 0 && apart > near_sq {
            continue;
        }
        if !x_locked && gx <= limit {
            let skip = matches!(best_x, Some(lead) if lead.by.abs() <= 0.5 && !(apart < lead.apart));
            if !skip {
                check_axis(
                    &mut best_x,
                    to,
                    mine_x,
                    lines(left, right),
                    fmin(b.top, top),
                    fmax(b.bottom, bottom),
                    limit,
                    apart,
                );
                if matches!(best_x, Some(lead) if lead.by.abs() <= 0.5 && lead.apart == 0.0) {
                    x_locked = true;
                }
            }
        }
        if !y_locked && gy <= limit {
            let skip = matches!(best_y, Some(lead) if lead.by.abs() <= 0.5 && !(apart < lead.apart));
            if !skip {
                check_axis(
                    &mut best_y,
                    to,
                    mine_y,
                    lines(top, bottom),
                    fmin(b.left, left),
                    fmax(b.right, right),
                    limit,
                    apart,
                );
                if matches!(best_y, Some(lead) if lead.by.abs() <= 0.5 && lead.apart == 0.0) {
                    y_locked = true;
                }
            }
        }
        if x_locked && y_locked {
            break;
        }
    }
    [best_x, best_y]
}

/// Writes one axis of the snap output: the guide's numbers, or -1 and zeros when there is none.
fn write_guide(guide: Option<Guide>, out: &mut [f64]) {
    let values = match guide {
        Some(g) => [g.to as f64, g.edge as f64, g.to_edge as f64, g.at, g.from, g.till, g.by],
        None => [-1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
    };
    for (slot, value) in out.iter_mut().zip(values) {
        *slot = value;
    }
}

#[inline]
fn beside(other: &[f64; STRIDE], bx: &[f64; STRIDE]) -> bool {
    let overlap = fmin(other[3], bx[3]) - fmax(other[1], bx[1]);
    let min_h = fmin(other[3] - other[1], bx[3] - bx[1]);
    overlap > min_h / 2.0
}

#[inline]
fn midpoint(b: &[f64; STRIDE], across: bool) -> f64 {
    if across { b[0] + (b[2] - b[0]) / 2.0 } else { b[1] + (b[3] - b[1]) / 2.0 }
}

/// Picks the drop slot and insertion line inside a container whose flow children are packed in `rects`.
#[allow(clippy::too_many_arguments)]
pub fn slot(rects: &[f64], parent: Bounds, x: f64, y: f64, lead_x: f64, lead_y: f64, flex_row: bool) -> DropSlot {
    let chunks = rects.as_chunks::<STRIDE>().0;
    let mut best: Option<(usize, &[f64; STRIDE])> = None;
    let mut best_sq = f64::INFINITY;
    for (n, chunk) in chunks.iter().enumerate() {
        let dx = fmax(fmax(chunk[0] - x, 0.0), x - chunk[2]);
        let dx_sq = dx * dx;
        if dx_sq >= best_sq {
            continue;
        }
        let dy = fmax(fmax(chunk[1] - y, 0.0), y - chunk[3]);
        let d = dx_sq + dy * dy;
        if d < best_sq {
            best_sq = d;
            best = Some((n, chunk));
            if d == 0.0 {
                break;
            }
        }
    }
    let Some((best_idx, bx)) = best else {
        return DropSlot {
            index: -1,
            dom_before: false,
            line_x: parent.left + 4.0,
            line_y: parent.top + 4.0,
            line_w: fmax(parent.right - parent.left - 8.0, 8.0),
            line_h: 2.0,
            far_sq: 0.0,
        };
    };

    let prev = best_idx.checked_sub(1).and_then(|i| chunks.get(i));
    let next = chunks.get(best_idx + 1);
    let across = prev.is_some_and(|p| beside(p, bx))
        || next.is_some_and(|n| beside(n, bx))
        || (prev.is_none() && next.is_none() && flex_row);
    let mid_box = midpoint(bx, across);
    let first = (if across { x } else { y }) < mid_box;
    let aligned = |other: &[f64; STRIDE]| !across || beside(other, bx);
    let reversed = if let Some(n) = next.filter(|n| aligned(n)) {
        midpoint(n, across) < mid_box
    } else if let Some(p) = prev.filter(|p| aligned(p)) {
        midpoint(p, across) > mid_box
    } else {
        false
    };
    let dom_before = first != reversed;
    let side = if dom_before { prev } else { next };
    let edge = if across {
        if first { bx[0] } else { bx[2] }
    } else if first {
        bx[1]
    } else {
        bx[3]
    };
    let gap = side.filter(|s| aligned(s)).map(|s| {
        if first {
            if across { s[2] } else { s[3] }
        } else if across {
            s[0]
        } else {
            s[1]
        }
    });
    let at = match gap {
        Some(g) if if first { g <= edge } else { g >= edge } => (g + edge) / 2.0,
        _ => edge + if first { -4.0 } else { 4.0 },
    };

    let later = |other: &[f64; STRIDE]| -> bool {
        other[1] >= bx[3] - 1.0 || (across && beside(other, bx) && other[0] >= bx[2] - 1.0)
    };
    let mut has_later = first || next.is_some_and(later) || prev.is_some_and(later);
    if !has_later {
        let skip_start = best_idx.saturating_sub(1);
        let skip_end = best_idx + 1;
        for (n, chunk) in chunks.iter().enumerate() {
            if (n < skip_start || n > skip_end) && later(chunk) {
                has_later = true;
                break;
            }
        }
    }

    let ldx = if across { fmax(lead_x - bx[2], 0.0) } else { fmax(fmax(bx[0] - x, 0.0), x - bx[2]) };
    let ldy = if across { fmax(fmax(bx[1] - y, 0.0), y - bx[3]) } else { fmax(lead_y - bx[3], 0.0) };
    let landing_sq = ldx * ldx + ldy * ldy;
    let far_sq = if !has_later { fmin(best_sq, landing_sq) } else { best_sq };

    let (line_x, line_y, line_w, line_h) =
        if across { (at - 1.0, bx[1], 2.0, bx[3] - bx[1]) } else { (bx[0], at - 1.0, bx[2] - bx[0], 2.0) };

    DropSlot { index: best_idx as i32, dom_before, line_x, line_y, line_w, line_h, far_sq }
}

/// Picks which ancestor in `chain` accepts the drop: returns `i * 2` for `chain[i]`,
/// `i * 2 + 1` for `chain[i].parentElement`, or `-1` when none accepts.
/// Each rect's fifth value holds flags: bit 0 = `accepts(node)`, bit 1 = `outside`.
pub fn container(rects: &[f64], x: f64, y: f64) -> i32 {
    for (i, &[left, top, right, bottom, flags]) in rects.as_chunks::<STRIDE>().0.iter().enumerate() {
        let flags = flags as u32;
        let edge = fmin(fmin(12.0, (right - left) / 4.0), (bottom - top) / 4.0);
        let inner = x > left + edge && x < right - edge && y > top + edge && y < bottom - edge;
        let accepts_self = flags & 1 != 0;
        let outside = flags & 2 != 0;
        if accepts_self && (inner || !outside) {
            return (i * 2) as i32;
        }
        if outside {
            return (i * 2 + 1) as i32;
        }
    }
    -1
}

/// Hit-tests the 8 resize handles and 4 padding/margin bands on the selected box.
/// `edges` holds `[pad0..4, border0..4, margin0..4]`.
/// Returns `0` for none, `(1 << 4) | dir` for handle `0..7` (nw, ne, se, sw, n, e, s, w),
/// `(2 << 4) | side` for padding, or `(3 << 4) | side` for margin.
#[allow(clippy::too_many_arguments)]
pub fn zone(b: Bounds, x: f64, y: f64, sized: bool, handle_reach: f64, grab: f64, edges: &[f64; 12]) -> u32 {
    if sized {
        let cx = b.left + (b.right - b.left) / 2.0;
        let cy = b.top + (b.bottom - b.top) / 2.0;
        let handles = [
            (b.left, b.top),
            (b.right, b.top),
            (b.right, b.bottom),
            (b.left, b.bottom),
            (cx, b.top),
            (b.right, cy),
            (cx, b.bottom),
            (b.left, cy),
        ];
        for (dir, (hx, hy)) in handles.into_iter().enumerate() {
            if (x - hx).abs() <= handle_reach && (y - hy).abs() <= handle_reach {
                return (1 << 4) | dir as u32;
            }
        }
    }
    let inside = x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
    let depth = if inside {
        [y - b.top - edges[4], b.right - edges[5] - x, b.bottom - edges[6] - y, x - b.left - edges[7]]
    } else {
        [
            if x >= b.left && x <= b.right { b.top - y } else { -1.0 },
            if y >= b.top && y <= b.bottom { x - b.right } else { -1.0 },
            if x >= b.left && x <= b.right { y - b.bottom } else { -1.0 },
            if y >= b.top && y <= b.bottom { b.left - x } else { -1.0 },
        ]
    };
    let band: [f64; 4] =
        if inside { [edges[0], edges[1], edges[2], edges[3]] } else { [edges[8], edges[9], edges[10], edges[11]] };
    let mut best_side: Option<usize> = None;
    let mut best_d = 0.0;
    for (side, (d, bval)) in depth.into_iter().zip(band).enumerate() {
        if d >= 0.0 && d <= fmax(bval, grab) && (best_side.is_none() || d < best_d) {
            best_side = Some(side);
            best_d = d;
        }
    }
    match best_side {
        None => 0,
        Some(side) => ((if inside { 2 } else { 3 }) << 4) | side as u32,
    }
}

/// Matches JS `Math.max(0, Math.round(x))` for finite inputs (ties round toward +inf).
#[inline]
fn js_round_min0(x: f64) -> f64 {
    if x < 0.5 { 0.0 } else { ((x + 0.5) as u64) as f64 }
}

/// Matches JS `Math.max(1, Math.round(x))` for finite inputs (ties round toward +inf).
#[inline]
fn js_round_min1(x: f64) -> f64 {
    if x < 1.5 { 1.0 } else { ((x + 0.5) as u64) as f64 }
}

/// Computes resized dimensions or linked spacing values for a canvas drag.
/// `kind`: 1 = size, 2 = padding, 3 = margin. `flags`: bit 0 = shift, bit 1 = alt, bit 2 = content box.
#[allow(clippy::too_many_arguments)]
pub fn resize(
    kind: u32,
    index: u32,
    dx: f64,
    dy: f64,
    w0: f64,
    h0: f64,
    flags: u32,
    edges: &[f64; 12],
) -> [f64; RESIZE_OUT] {
    let shift = flags & 1 != 0;
    let alt = flags & 2 != 0;
    let content = flags & 4 != 0;

    if kind == 1 {
        const SX: [f64; 8] = [-1.0, 1.0, 1.0, -1.0, 0.0, 1.0, 0.0, -1.0];
        const SY: [f64; 8] = [-1.0, -1.0, 1.0, 1.0, -1.0, 0.0, 1.0, 0.0];
        let dir = (index as usize) & 7;
        let sx = SX[dir];
        let sy = SY[dir];
        let by = if alt { 2.0 } else { 1.0 };
        let mut w = w0 + sx * dx * by;
        let mut h = h0 + sy * dy * by;
        if shift && sx != 0.0 && sy != 0.0 && w0 != 0.0 && h0 != 0.0 {
            if (w / w0).abs() > (h / h0).abs() {
                h = (w * h0) / w0;
            } else {
                w = (h * w0) / h0;
            }
        }
        let extra_w = if content { edges[1] + edges[3] + edges[5] + edges[7] } else { 0.0 };
        let extra_h = if content { edges[0] + edges[2] + edges[4] + edges[6] } else { 0.0 };
        let cw = js_round_min1(w - extra_w);
        let ch = js_round_min1(h - extra_h);
        let mask = u32::from(sx != 0.0) | (u32::from(sy != 0.0) << 1);
        let size_w = if sx != 0.0 { cw + extra_w } else { w0 };
        let size_h = if sy != 0.0 { ch + extra_h } else { h0 };
        return [mask as f64, cw, ch, size_w, size_h];
    }

    let side = (index as usize) & 3;
    let band: [f64; 4] =
        if kind == 2 { [edges[0], edges[1], edges[2], edges[3]] } else { [edges[8], edges[9], edges[10], edges[11]] };
    let out_delta = (if side == 0 || side == 3 { -1.0 } else { 1.0 }) * (if side & 1 == 1 { dx } else { dy });
    let was = band[side];
    let value = js_round_min0(was + if kind == 2 { -out_delta } else { out_delta });
    let side_mask: u32 = if shift || (!alt && band[1] == band[0] && band[2] == band[0] && band[3] == band[0]) {
        0b1111
    } else if alt || band[side] != band[(side + 2) & 3] {
        1 << side
    } else {
        (1 << side) | (1 << ((side + 2) & 3))
    };
    [side_mask as f64, value, 0.0, 0.0, 0.0]
}

const TAB: f64 = 22.0;
const TUCK: f64 = 9.0;

#[allow(clippy::too_many_arguments)]
fn mode_fits(
    mode: u32,
    room_up: f64,
    room_down: f64,
    h: f64,
    size_h: f64,
    room: f64,
    r_left: f64,
    r_right: f64,
    w: f64,
    vw: f64,
) -> bool {
    match mode {
        0 => room_up >= h && size_h <= room,
        1 => room_down >= h && size_h <= room,
        2 => r_right + 8.0 + w <= vw - 8.0,
        3 => r_left - 8.0 - w >= 8.0,
        4 => room_up >= fmin(h, 120.0),
        _ => room_down >= fmin(h, 120.0),
    }
}

/// Places the selection card and its move tab (`rowSpot` + `placeCard`), keeping them clear of the
/// selection and inside the viewport.
pub fn place(p: &[f64; PLACE_IN]) -> [f64; PLACE_OUT] {
    let r_left = p[0];
    let r_top = p[1];
    let r_right = p[2];
    let r_bottom = p[3];
    let vw = p[4];
    let vh = p[5];
    let closed_w = p[6];
    let closed_h = p[7];
    let open_w = p[8];
    let open_h = p[9];
    let row_w = p[10];
    let row_h = p[11];
    let nav_w = p[12];
    let nav_h = p[13];
    let pinned_x = p[14];
    let pinned_y = p[15];
    let flags = p[16] as u32;
    let prev_mode = (p[17] as u32).min(5);
    let bar_edge_pad = p[18];
    let bar_span = p[19];

    let open = flags & 1 != 0;
    let full = flags & 2 != 0;
    let bar_hidden = flags & 4 != 0;
    let pinned = flags & 8 != 0;
    let has_prev = flags & 16 != 0;
    let prev_above = flags & 32 != 0;

    let room = vh - 16.0 - TAB;
    let size_w = if full { open_w } else { closed_w };
    let size_h = if full { open_h } else { closed_h };
    let w = size_w;
    let h = fmin(size_h, room);

    let x;
    let y;
    let tall;
    let mut up = false;
    let mut left = false;
    let mut has_dir = false;
    let mut dir_above = false;
    let mut dir_mode = 0u32;

    if pinned {
        x = fmax(8.0, fmin(vw - w - 8.0, pinned_x));
        y = fmax(8.0, fmin(vh - h - 8.0 - TAB, pinned_y));
        tall = h;
    } else {
        let gap = 4.0 + TAB;
        let raw = [
            (r_left, r_top - gap - row_h),
            (r_left, r_bottom + gap),
            (r_right + 8.0, r_top),
            (r_left - 8.0 - row_w, r_top),
        ];
        let mut rx = 0.0;
        let mut ry = 0.0;
        let mut best_cover = f64::INFINITY;
        for (kx, ky) in raw {
            let sx = fmax(8.0, fmin(vw - row_w - 8.0, kx));
            let sy = fmax(8.0, fmin(vh - row_h - 8.0, ky));
            let c = fmax(0.0, fmin(sx + row_w, r_right) - fmax(sx, r_left))
                * fmax(0.0, fmin(sy + row_h, r_bottom) - fmax(sy, r_top));
            if c < best_cover {
                best_cover = c;
                rx = sx;
                ry = sy;
            }
        }
        if !open {
            x = rx;
            y = ry;
            tall = h;
        } else {
            let above = ry + row_h <= r_top + 1.0;
            let room_up = ry + row_h - 8.0;
            let room_down = vh - 8.0 - TAB - ry;
            let mode = if has_prev
                && prev_above == above
                && mode_fits(prev_mode, room_up, room_down, h, size_h, room, r_left, r_right, w, vw)
            {
                prev_mode
            } else {
                let order = if above { [0, 2, 3, 1, 4, 5] } else { [1, 2, 3, 0, 5, 4] };
                let mut picked = if room_up > room_down { 4 } else { 5 };
                for m in order {
                    if mode_fits(m, room_up, room_down, h, size_h, room, r_left, r_right, w, vw) {
                        picked = m;
                        break;
                    }
                }
                picked
            };
            has_dir = true;
            dir_above = above;
            dir_mode = mode;
            left = mode == 3 || (mode != 2 && rx + w > vw - 8.0);
            if mode == 2 || mode == 3 {
                x = if mode == 2 { r_right + 8.0 } else { r_left - 8.0 - w };
                y = fmax(8.0, fmin(vh - 8.0 - TAB - h, r_top));
                tall = h;
            } else {
                up = mode == 0 || mode == 4;
                tall = fmin(h, if up { room_up } else { room_down });
                x = fmax(8.0, if left { rx + row_w - w } else { rx });
                y = if up { ry + row_h - tall } else { ry };
            }
        }
    }

    let cx = if full && left { x + w - closed_w } else { x };
    let cy = if full && up { y + tall - closed_h } else { y };
    let cw = if full { closed_w } else { w };
    let ch = if full { closed_h } else { tall };
    let max_h = if !full && tall < h { tall } else { room };

    let mid = if !bar_hidden && bar_edge_pad >= 0.0 {
        if left && !full { cx + cw - bar_edge_pad - bar_span / 2.0 } else { cx + bar_edge_pad + bar_span / 2.0 }
    } else {
        cx + cw / 2.0
    };
    let ax = fmax(0.0, fmin(vw - nav_w, mid - nav_w / 2.0));
    let below_y = cy + ch - TUCK;
    let above_y = cy - TAB;
    let in_view = |sy: f64| sy >= 0.0 && sy + nav_h <= vh;
    let row_on_top = if open { !up } else { cy + ch / 2.0 > (r_top + r_bottom) / 2.0 };
    let hang_top =
        if row_on_top { in_view(above_y) || !in_view(below_y) } else { !in_view(below_y) && in_view(above_y) };
    let ny = if hang_top { above_y } else { below_y };

    let out_flags = u32::from(up)
        | (u32::from(left) << 1)
        | (u32::from(hang_top) << 2)
        | (u32::from(has_dir) << 3)
        | (u32::from(dir_above) << 4);
    [cx, cy, max_h, ax, ny, out_flags as f64, dir_mode as f64]
}

// What JavaScript reads and writes. `static mut` is global memory Rust cannot prove is used safely,
// so each access sits in an `unsafe` block that says why it is fine.
static mut INPUT: [f64; CAPACITY * STRIDE] = [0.0; CAPACITY * STRIDE];
static mut OUTPUT: [f64; CAPACITY] = [0.0; CAPACITY];
static mut OUTPUT_U32: [u32; CAPACITY] = [0; CAPACITY];

fn floats(count: u32) -> usize {
    (count as usize).min(CAPACITY) * STRIDE
}

// `no_mangle` keeps the export's name as written; `extern "C"` gives it the plain calling convention
// WebAssembly exports use. JavaScript sees each as a function on `instance.exports`.
#[unsafe(no_mangle)]
pub extern "C" fn mm_input() -> *mut f64 {
    (&raw mut INPUT).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn mm_output() -> *mut f64 {
    (&raw mut OUTPUT).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn mm_output_u32() -> *mut u32 {
    (&raw mut OUTPUT_U32).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn mm_capacity() -> u32 {
    CAPACITY as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn mm_enclosed(count: u32, left: f64, top: f64, right: f64, bottom: f64) -> u32 {
    // SAFETY: WebAssembly runs one export at a time and none keeps a reference after it returns,
    // so these are the only references to the two buffers while this call runs.
    let (rects, out) = unsafe {
        (
            core::slice::from_raw_parts((&raw const INPUT).cast::<f64>(), floats(count)),
            core::slice::from_raw_parts_mut((&raw mut OUTPUT_U32).cast::<u32>(), CAPACITY),
        )
    };
    enclosed(rects, Bounds { left, top, right, bottom }, out) as u32
}

/// Returns 1 when there is a vertical guide (x axis), plus 2 when there is a horizontal one (y axis).
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn mm_snap(
    count: u32,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    reach: f64,
    hold: f64,
    near: f64,
) -> u32 {
    // SAFETY: as in `mm_enclosed`, nothing else references the buffers during this call.
    let (rects, out) = unsafe {
        (
            core::slice::from_raw_parts((&raw const INPUT).cast::<f64>(), floats(count)),
            core::slice::from_raw_parts_mut((&raw mut OUTPUT).cast::<f64>(), AXIS * 2),
        )
    };
    let [x, y] = snap(rects, Bounds { left, top, right, bottom }, Limits { reach, hold, near });
    write_guide(x, &mut out[..AXIS]);
    write_guide(y, &mut out[AXIS..]);
    u32::from(x.is_some()) | u32::from(y.is_some()) << 1
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn mm_slot(
    count: u32,
    p_left: f64,
    p_top: f64,
    p_right: f64,
    p_bottom: f64,
    x: f64,
    y: f64,
    lead_x: f64,
    lead_y: f64,
    flex_row: u32,
) -> u32 {
    // SAFETY: as in `mm_enclosed`, nothing else references the buffers during this call.
    let (rects, out) = unsafe {
        (
            core::slice::from_raw_parts((&raw const INPUT).cast::<f64>(), floats(count)),
            &mut *((&raw mut OUTPUT).cast::<[f64; SLOT_OUT]>()),
        )
    };
    let res = slot(
        rects,
        Bounds { left: p_left, top: p_top, right: p_right, bottom: p_bottom },
        x,
        y,
        lead_x,
        lead_y,
        flex_row != 0,
    );
    *out = [
        res.index as f64,
        if res.dom_before { 1.0 } else { 0.0 },
        res.line_x,
        res.line_y,
        res.line_w,
        res.line_h,
        res.far_sq,
    ];
    u32::from(res.index >= 0)
}

#[unsafe(no_mangle)]
pub extern "C" fn mm_container(count: u32, x: f64, y: f64) -> i32 {
    // SAFETY: as in `mm_enclosed`, nothing else references `INPUT` during this call.
    let rects = unsafe { core::slice::from_raw_parts((&raw const INPUT).cast::<f64>(), floats(count)) };
    container(rects, x, y)
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn mm_zone(
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    x: f64,
    y: f64,
    sized: u32,
    handle_reach: f64,
    grab: f64,
) -> u32 {
    // SAFETY: `INPUT` has CAPACITY * STRIDE >= 12 elements, and nothing else references it during this call.
    let edges = unsafe { &*((&raw const INPUT).cast::<[f64; 12]>()) };
    zone(Bounds { left, top, right, bottom }, x, y, sized != 0, handle_reach, grab, edges)
}

#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn mm_resize(kind: u32, index: u32, dx: f64, dy: f64, w0: f64, h0: f64, flags: u32) {
    // SAFETY: `INPUT` holds at least 12 elements and `OUTPUT` holds at least RESIZE_OUT elements.
    let (edges, out) =
        unsafe { (&*((&raw const INPUT).cast::<[f64; 12]>()), &mut *((&raw mut OUTPUT).cast::<[f64; RESIZE_OUT]>())) };
    *out = resize(kind, index, dx, dy, w0, h0, flags, edges);
}

#[unsafe(no_mangle)]
pub extern "C" fn mm_place() {
    // SAFETY: `INPUT` holds at least PLACE_IN elements and `OUTPUT` holds at least PLACE_OUT elements.
    let (params, out) = unsafe {
        (&*((&raw const INPUT).cast::<[f64; PLACE_IN]>()), &mut *((&raw mut OUTPUT).cast::<[f64; PLACE_OUT]>()))
    };
    *out = place(params);
}

// Without std, the crate says what a panic does. In the .wasm it traps, which JavaScript receives
// as a `WebAssembly.RuntimeError`; a native build without tests, such as an editor's check, just stops.
#[cfg(not(test))]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    #[cfg(target_arch = "wasm32")]
    core::arch::wasm32::unreachable();
    #[cfg(not(target_arch = "wasm32"))]
    loop {}
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMITS: Limits = Limits { reach: 6.0, hold: 12.0, near: 160.0 };

    fn rect(left: f64, top: f64, right: f64, bottom: f64, extra: f64) -> [f64; STRIDE] {
        [left, top, right, bottom, extra]
    }
    fn bounds(left: f64, top: f64, right: f64, bottom: f64) -> Bounds {
        Bounds { left, top, right, bottom }
    }
    fn picked(rects: &[[f64; STRIDE]], marquee: Bounds) -> Vec<u32> {
        let mut out = vec![0u32; rects.len()];
        let found = enclosed(rects.as_flattened(), marquee, &mut out);
        out.truncate(found);
        out
    }

    #[test]
    fn enclosed_includes_rects_touching_the_marquee() {
        let rects = [rect(10.0, 10.0, 50.0, 50.0, 1.0), rect(9.0, 10.0, 50.0, 50.0, 2.0)];
        assert_eq!(picked(&rects, bounds(10.0, 10.0, 50.0, 50.0)), [0]);
    }

    #[test]
    fn enclosed_lets_a_group_claim_its_descendants() {
        let rects = [
            rect(0.0, 0.0, 100.0, 100.0, 3.0),
            rect(10.0, 10.0, 20.0, 20.0, 2.0),
            rect(30.0, 30.0, 40.0, 40.0, 3.0),
            rect(50.0, 50.0, 60.0, 60.0, 4.0),
        ];
        assert_eq!(picked(&rects, bounds(0.0, 0.0, 100.0, 100.0)), [0, 3]);
        assert_eq!(picked(&rects, bounds(5.0, 5.0, 100.0, 100.0)), [1, 2, 3]);
    }

    #[test]
    fn enclosed_finds_nothing_in_no_rects() {
        assert_eq!(picked(&[], bounds(0.0, 0.0, 100.0, 100.0)), Vec::<u32>::new());
    }

    #[test]
    fn snap_aligns_to_the_closest_edge() {
        let rects = [rect(103.0, 200.0, 153.0, 250.0, 0.0), rect(98.0, 300.0, 148.0, 350.0, 0.0)];
        let [x, y] = snap(rects.as_flattened(), bounds(100.0, 100.0, 150.0, 150.0), LIMITS);
        let x = x.unwrap();
        assert_eq!((x.to, x.edge, x.to_edge, x.by), (1, 0, 0, -2.0));
        assert_eq!((x.at, x.from, x.till), (98.0, 100.0, 350.0));
        assert_eq!(y, None);
    }

    #[test]
    fn snap_breaks_a_near_tie_by_distance() {
        let rects = [rect(102.0, 300.0, 152.0, 350.0, 0.0), rect(102.5, 160.0, 152.5, 210.0, 0.0)];
        let [x, _] = snap(rects.as_flattened(), bounds(100.0, 100.0, 150.0, 150.0), LIMITS);
        assert_eq!(x.unwrap().to, 1);
    }

    #[test]
    fn snap_matches_centers_only_with_centers() {
        let rects = [rect(0.0, 300.0, 250.0, 350.0, HOME as f64)];
        let [x, _] = snap(rects.as_flattened(), bounds(100.0, 100.0, 150.0, 150.0), LIMITS);
        assert_eq!(x.unwrap().by, 0.0);
        assert_eq!((x.unwrap().edge, x.unwrap().to_edge), (1, 1));
    }

    #[test]
    fn snap_skips_far_candidates_unless_they_are_home() {
        let far = rect(100.0, 400.0, 150.0, 450.0, 0.0);
        let dragged = bounds(100.0, 100.0, 150.0, 150.0);
        assert_eq!(snap(&far, dragged, LIMITS), [None, None]);
        let home = rect(100.0, 400.0, 150.0, 450.0, HOME as f64);
        assert_eq!(snap(&home, dragged, LIMITS)[0].unwrap().by, 0.0);
    }

    #[test]
    fn snap_reaches_farther_to_the_holder() {
        let rects = [rect(110.0, 0.0, 300.0, 300.0, (HOME | HOLDER) as f64)];
        let dragged = bounds(100.0, 100.0, 150.0, 150.0);
        assert_eq!(snap(rects.as_flattened(), dragged, LIMITS)[0].unwrap().by, 10.0);
        let plain = [rect(110.0, 0.0, 300.0, 300.0, HOME as f64)];
        assert_eq!(snap(plain.as_flattened(), dragged, LIMITS)[0], None);
    }

    #[test]
    fn snap_writes_minus_one_for_a_missing_axis() {
        let mut out = [9.0; AXIS];
        write_guide(None, &mut out);
        assert_eq!(out, [-1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    }

    #[test]
    fn slot_picks_horizontal_gap_in_row() {
        let rects = [rect(10.0, 10.0, 110.0, 70.0, 0.0), rect(120.0, 10.0, 220.0, 70.0, 0.0)];
        let parent = bounds(0.0, 0.0, 300.0, 80.0);
        let res = slot(rects.as_flattened(), parent, 130.0, 40.0, 130.0, 40.0, true);
        assert_eq!(res.index, 1);
        assert!(res.dom_before);
        assert_eq!((res.line_x, res.line_y, res.line_w, res.line_h), (114.0, 10.0, 2.0, 60.0));
        assert_eq!(res.far_sq, 0.0);
    }

    #[test]
    fn slot_handles_empty_parent_and_reversed_row() {
        let parent = bounds(10.0, 20.0, 210.0, 100.0);
        let empty = slot(&[], parent, 50.0, 50.0, 50.0, 50.0, false);
        assert_eq!(empty.index, -1);
        assert_eq!((empty.line_x, empty.line_y, empty.line_w, empty.line_h), (14.0, 24.0, 192.0, 2.0));

        let rev = [rect(120.0, 10.0, 220.0, 70.0, 0.0), rect(10.0, 10.0, 110.0, 70.0, 0.0)];
        let res = slot(rev.as_flattened(), parent, 130.0, 40.0, 130.0, 40.0, true);
        assert_eq!(res.index, 0);
        assert!(!res.dom_before);
    }

    #[test]
    fn container_chooses_inner_self_or_outside_parent() {
        let chain = [rect(0.0, 0.0, 100.0, 100.0, 3.0)];
        assert_eq!(container(chain.as_flattened(), 50.0, 50.0), 0);
        assert_eq!(container(chain.as_flattened(), 4.0, 50.0), 1);
        let self_only = [rect(0.0, 0.0, 100.0, 100.0, 1.0)];
        assert_eq!(container(self_only.as_flattened(), 4.0, 50.0), 0);
        assert_eq!(container(&[], 50.0, 50.0), -1);
    }

    #[test]
    fn zone_hits_handles_padding_and_margin() {
        let b = bounds(30.0, 30.0, 270.0, 170.0);
        let edges = [20.0, 20.0, 20.0, 20.0, 0.0, 0.0, 0.0, 0.0, 30.0, 30.0, 30.0, 30.0];
        assert_eq!(zone(b, 270.0, 100.0, true, 5.0, 6.0, &edges), (1 << 4) | 5);
        assert_eq!(zone(b, 150.0, 40.0, true, 5.0, 6.0, &edges), 2 << 4);
        assert_eq!(zone(b, 150.0, 15.0, true, 5.0, 6.0, &edges), 3 << 4);
        assert_eq!(zone(b, 150.0, 100.0, true, 5.0, 6.0, &edges), 0);
    }

    #[test]
    fn resize_scales_aspect_locked_and_links_spacing() {
        let edges = [20.0, 40.0, 20.0, 40.0, 0.0, 0.0, 0.0, 0.0, 10.0, 10.0, 10.0, 10.0];
        let r = resize(1, 2, 48.0, 10.0, 240.0, 140.0, 1 | 4, &edges);
        assert_eq!(r, [3.0, 208.0, 128.0, 288.0, 168.0]);
        let p = resize(2, 0, 0.0, 10.0, 240.0, 140.0, 0, &edges);
        assert_eq!(p, [5.0, 30.0, 0.0, 0.0, 0.0]);
        let p_alt = resize(2, 0, 0.0, 10.0, 240.0, 140.0, 2, &edges);
        assert_eq!(p_alt, [1.0, 30.0, 0.0, 0.0, 0.0]);
        let m = resize(3, 0, 0.0, -10.0, 240.0, 140.0, 0, &edges);
        assert_eq!(m, [15.0, 20.0, 0.0, 0.0, 0.0]);
    }

    #[test]
    fn place_keeps_card_and_tab_clear_of_selection() {
        let mut p = [0.0; PLACE_IN];
        p[0..4].copy_from_slice(&[100.0, 400.0, 300.0, 440.0]);
        p[4..6].copy_from_slice(&[1280.0, 800.0]);
        p[6..8].copy_from_slice(&[128.0, 38.0]);
        p[8..10].copy_from_slice(&[240.0, 300.0]);
        p[10..12].copy_from_slice(&[128.0, 38.0]);
        p[12..14].copy_from_slice(&[92.0, 28.0]);
        p[16] = (1 | 2) as f64;
        p[18] = 5.0;
        p[19] = 118.0;
        let out = place(&p);
        let (cx, cy, _max_h, _nx, ny, flags, mode) =
            (out[0], out[1], out[2], out[3], out[4], out[5] as u32, out[6] as u32);
        assert_eq!(mode, 0);
        assert_ne!(flags & 1, 0);
        assert_eq!(flags & 4, 0);
        assert!(cy + 38.0 <= 400.0);
        assert!(ny + 28.0 <= 400.0);
        assert_eq!(cx, 100.0);
    }
}
