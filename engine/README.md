# movemode-engine

The geometry movemode repeats on every pointer move, in Rust compiled to WebAssembly:

- `enclosed`: which rects a marquee fully encloses, as `boxSelect` in `src/move.ts` decides.
- `snap`: the alignment guide a dragged box snaps to on each axis, as `snapTo` scores its candidates.
- `slot`: the drop slot and insertion line inside a container, as `among` chooses it.
- `container`: which ancestor in a hit-test chain accepts a drop, as `slotAt` filters it.
- `zone`: resize handle and padding/margin band hit-testing, as `zoneAt` decides.
- `resize`: aspect-locked resize and linked spacing math, as `moveCanvas` computes it.
- `place`: floating card and move-tab placement inside the viewport, as `placeCard` places them.

`mountMove` loads the `.wasm` by default via `createEngine` and falls back to the JavaScript twin where WebAssembly cannot start. `src/engine.ts` also exports `createJsEngine`, the standalone JavaScript twin and reference the tests compare against.

## Memory

The crate has no allocator, so its memory never grows and the views JavaScript makes once stay valid. It reserves fixed buffers of `f64` (and `u32` for `enclosed` indices), and JavaScript writes into one and reads the other through typed-array views at the addresses `mm_input()`, `mm_output()` and `mm_output_u32()` return.

- Input: up to `mm_capacity()` rects (65,536), five floats each: left, top, right, bottom, then one value per kernel (subtree end for `enclosed`, flags for `snap` and `container`), or fixed parameter vectors for `zone`, `resize` and `place`. A call with more rects reads the first 65,536.
- Output of `mm_enclosed`: `u32` indices of the enclosed rects; returns how many.
- Output of `mm_snap`: seven floats for x, then seven for y; returns 1 for x plus 2 for y.
- Output of `mm_slot`: seven floats (closest child index or -1, domBefore, line x/y/w/h, squared distance); returns 1 when a child was found, 0 when empty.
- Output of `mm_container`: `i * 2` for ancestor `i`, `i * 2 + 1` for its parent, or `-1`.
- Output of `mm_zone`: bit-packed kind and index (`0` none, `(1 << 4) | dir`, `(2 << 4) | side`, `(3 << 4) | side`).
- Output of `mm_resize`: five floats (mask, width/value, height, display width, display height).
- Output of `mm_place`: seven floats (cx, cy, maxH, nx, ny, flags, mode).

Everything else is safe Rust over slices. `unsafe` appears only in the `mm_*` functions that turn the buffers into slices.

## Test and rebuild

Run commands from this folder: `rust-toolchain.toml` pins the compiler, and rustup installs it on first use.

```sh
cargo test          # the kernels' unit tests, natively
cargo clippy --all-targets -- -D warnings
pnpm engine         # from the repository root: rebuilds the .wasm into src/engine.wasm.ts
pnpm test           # from the root: the .wasm against the JavaScript kernels on 1,000 random scenes
pnpm bench:engine   # JavaScript against WebAssembly across kernels
```

`src/engine.wasm.ts` is generated and committed, so `pnpm build` needs no Rust. After changing `src/lib.rs`, change `createJsEngine` (and the fallback in `src/move.ts`) the same way, run `pnpm engine`, and commit both.
