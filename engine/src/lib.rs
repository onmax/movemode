//! The geometry kernels of movemode's drag and marquee, compiled to WebAssembly.
//! `src/engine.ts` loads the .wasm and holds the same kernels in JavaScript as the fallback.

// No standard library in the .wasm: no allocator, no I/O, a smaller file. Tests run natively and keep std.
#![cfg_attr(not(test), no_std)]

/// Floats per rect in the input buffer: left, top, right, bottom, then one value the kernel reads.
pub const STRIDE: usize = 5;
/// Rects the input buffer holds. A call with more reads only the first `CAPACITY`.
pub const CAPACITY: usize = 65_536;
/// Floats per axis in the snap output: candidate, edge, candidate's edge, at, from, till, by.
pub const AXIS: usize = 7;
/// Snap flag: the candidate is the dragged element's parent or one of its descendants.
pub const HOME: u32 = 1;
/// Snap flag: the candidate is the dragged element's parent, which snaps from farther away.
pub const HOLDER: u32 = 2;

// `Clone, Copy` makes the struct copy on assignment like a number, instead of moving ownership.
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

/// Which rects the marquee fully encloses, in input order, as `boxSelect` decides.
/// A rect's fifth value is the index just past its last descendant among the rects, so an enclosed
/// rect claims its descendants and they are not listed. Writes the indices to `out`, returns how many.
pub fn enclosed(rects: &[f32], marquee: Bounds, out: &mut [f32]) -> usize {
    let mut found = 0;
    let mut until = 0.0;
    // `as_chunks` views the floats as rects of five; the pattern names each float, `enumerate` adds the index.
    for (i, &[left, top, right, bottom, end]) in rects.as_chunks::<STRIDE>().0.iter().enumerate() {
        let [left, top, right, bottom] = [left, top, right, bottom].map(f64::from);
        if left >= marquee.left
            && top >= marquee.top
            && right <= marquee.right
            && bottom <= marquee.bottom
            && i as f64 >= until
        {
            out[found] = i as f32;
            found += 1;
            until = f64::from(end);
        }
    }
    found
}

// The (mine, theirs) edge pairs `snapTo` compares, in its loop order: sides with sides, centers with centers.
const PAIRS: [(usize, usize); 5] = [(0, 0), (0, 2), (1, 1), (2, 0), (2, 2)];

fn lines(a: f64, b: f64) -> [f64; 3] {
    [a, (a + b) / 2.0, b]
}

/// The best horizontal and vertical alignment of `dragged` to the candidates, as `snapTo` scores it.
/// A rect's fifth value holds the `HOME` and `HOLDER` flags. `None` means no guide on that axis.
pub fn snap(rects: &[f32], dragged: Bounds, limits: Limits) -> [Option<Guide>; 2] {
    let b = dragged;
    let mut best: [Option<Guide>; 2] = [None, None];
    for (to, &[left, top, right, bottom, flags]) in rects.as_chunks::<STRIDE>().0.iter().enumerate() {
        let [left, top, right, bottom] = [left, top, right, bottom].map(f64::from);
        // `as` saturates: a float that is not a whole number in range still gives a valid u32.
        let flags = flags as u32;
        let gx = (left - b.right).max(0.0).max(b.left - right);
        let gy = (top - b.bottom).max(0.0).max(b.top - bottom);
        // Squared distances order the same way as distances, and need no square root, which core lacks.
        let apart = gx * gx + gy * gy;
        let limit = if flags & HOLDER != 0 { limits.hold } else { limits.reach };
        if (flags & HOME == 0 && apart > limits.near * limits.near) || (gx > limit && gy > limit) {
            continue;
        }
        let axes = [
            (gx, lines(b.left, b.right), lines(left, right), [b.top.min(top), b.bottom.max(bottom)]),
            (gy, lines(b.top, b.bottom), lines(top, bottom), [b.left.min(left), b.right.max(right)]),
        ];
        for (axis, (gap, mine, theirs, [from, till])) in axes.into_iter().enumerate() {
            if gap > limit {
                continue;
            }
            for (edge, to_edge) in PAIRS {
                let at = theirs[to_edge];
                let by = at - mine[edge];
                let closer = best[axis].is_none_or(|lead| by.abs() < lead.by.abs() - 0.5);
                let nearer =
                    best[axis].is_some_and(|lead| (by.abs() - lead.by.abs()).abs() <= 0.5 && apart < lead.apart);
                if by.abs() > limit || !(closer || nearer) {
                    continue;
                }
                best[axis] = Some(Guide { to, edge, to_edge, at, from, till, by, apart });
            }
        }
    }
    best
}

/// Writes one axis of the snap output: the guide's numbers, or -1 and zeros when there is none.
fn write_guide(guide: Option<Guide>, out: &mut [f32]) {
    let values = match guide {
        Some(g) => [g.to as f64, g.edge as f64, g.to_edge as f64, g.at, g.from, g.till, g.by],
        None => [-1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
    };
    for (slot, value) in out.iter_mut().zip(values) {
        *slot = value as f32;
    }
}

// What JavaScript reads and writes. `static mut` is global memory Rust cannot prove is used safely,
// so each access sits in an `unsafe` block that says why it is fine.
static mut INPUT: [f32; CAPACITY * STRIDE] = [0.0; CAPACITY * STRIDE];
static mut OUTPUT: [f32; CAPACITY] = [0.0; CAPACITY];

fn floats(count: u32) -> usize {
    (count as usize).min(CAPACITY) * STRIDE
}

// `no_mangle` keeps the export's name as written; `extern "C"` gives it the plain calling convention
// WebAssembly exports use. JavaScript sees each as a function on `instance.exports`.
#[unsafe(no_mangle)]
pub extern "C" fn mm_input() -> *mut f32 {
    (&raw mut INPUT).cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn mm_output() -> *mut f32 {
    (&raw mut OUTPUT).cast()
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
            core::slice::from_raw_parts((&raw const INPUT).cast::<f32>(), floats(count)),
            core::slice::from_raw_parts_mut((&raw mut OUTPUT).cast::<f32>(), CAPACITY),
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
            core::slice::from_raw_parts((&raw const INPUT).cast::<f32>(), floats(count)),
            core::slice::from_raw_parts_mut((&raw mut OUTPUT).cast::<f32>(), CAPACITY),
        )
    };
    let [x, y] = snap(rects, Bounds { left, top, right, bottom }, Limits { reach, hold, near });
    write_guide(x, &mut out[..AXIS]);
    write_guide(y, &mut out[AXIS..AXIS * 2]);
    u32::from(x.is_some()) | u32::from(y.is_some()) << 1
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

    fn rect(left: f32, top: f32, right: f32, bottom: f32, extra: f32) -> [f32; STRIDE] {
        [left, top, right, bottom, extra]
    }
    fn bounds(left: f64, top: f64, right: f64, bottom: f64) -> Bounds {
        Bounds { left, top, right, bottom }
    }
    fn picked(rects: &[[f32; STRIDE]], marquee: Bounds) -> Vec<f32> {
        let mut out = vec![0.0; rects.len()];
        let found = enclosed(rects.as_flattened(), marquee, &mut out);
        out.truncate(found);
        out
    }

    #[test]
    fn enclosed_includes_rects_touching_the_marquee() {
        let rects = [rect(10.0, 10.0, 50.0, 50.0, 1.0), rect(9.0, 10.0, 50.0, 50.0, 2.0)];
        assert_eq!(picked(&rects, bounds(10.0, 10.0, 50.0, 50.0)), [0.0]);
    }

    #[test]
    fn enclosed_lets_a_group_claim_its_descendants() {
        let rects = [
            rect(0.0, 0.0, 100.0, 100.0, 3.0),
            rect(10.0, 10.0, 20.0, 20.0, 2.0),
            rect(30.0, 30.0, 40.0, 40.0, 3.0),
            rect(50.0, 50.0, 60.0, 60.0, 4.0),
        ];
        assert_eq!(picked(&rects, bounds(0.0, 0.0, 100.0, 100.0)), [0.0, 3.0]);
        assert_eq!(picked(&rects, bounds(5.0, 5.0, 100.0, 100.0)), [1.0, 2.0, 3.0]);
    }

    #[test]
    fn enclosed_finds_nothing_in_no_rects() {
        assert_eq!(picked(&[], bounds(0.0, 0.0, 100.0, 100.0)), Vec::<f32>::new());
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
        let rects = [rect(0.0, 300.0, 250.0, 350.0, HOME as f32)];
        let [x, _] = snap(rects.as_flattened(), bounds(100.0, 100.0, 150.0, 150.0), LIMITS);
        assert_eq!(x.unwrap().by, 0.0);
        assert_eq!((x.unwrap().edge, x.unwrap().to_edge), (1, 1));
    }

    #[test]
    fn snap_skips_far_candidates_unless_they_are_home() {
        let far = rect(100.0, 400.0, 150.0, 450.0, 0.0);
        let dragged = bounds(100.0, 100.0, 150.0, 150.0);
        assert_eq!(snap(&far, dragged, LIMITS), [None, None]);
        let home = rect(100.0, 400.0, 150.0, 450.0, HOME as f32);
        assert_eq!(snap(&home, dragged, LIMITS)[0].unwrap().by, 0.0);
    }

    #[test]
    fn snap_reaches_farther_to_the_holder() {
        let rects = [rect(110.0, 0.0, 300.0, 300.0, (HOME | HOLDER) as f32)];
        let dragged = bounds(100.0, 100.0, 150.0, 150.0);
        assert_eq!(snap(rects.as_flattened(), dragged, LIMITS)[0].unwrap().by, 10.0);
        let plain = [rect(110.0, 0.0, 300.0, 300.0, HOME as f32)];
        assert_eq!(snap(plain.as_flattened(), dragged, LIMITS)[0], None);
    }

    #[test]
    fn snap_writes_minus_one_for_a_missing_axis() {
        let mut out = [9.0; AXIS];
        write_guide(None, &mut out);
        assert_eq!(out, [-1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    }
}
