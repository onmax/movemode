# movemode-engine

The geometry movemode repeats on every pointer move, in Rust compiled to WebAssembly:

- `enclosed`: which rects a marquee fully encloses, as `boxSelect` in `src/move.ts` decides.
- `snap`: the alignment guide a dragged box snaps to on each axis, as `snapTo` scores its candidates.

`src/engine.ts` loads the `.wasm` with `createEngine` and has the same kernels in JavaScript in `createJsEngine`, which is the fallback and the reference the tests compare against.

## Memory

The crate has no allocator, so its memory never grows and the views JavaScript makes once stay valid. It reserves two fixed buffers of `f64`, the numbers JavaScript computes in, and JavaScript writes into one and reads the other through `Float64Array` views at the addresses `mm_input()` and `mm_output()` return.

- Input: up to `mm_capacity()` rects (65,536), five floats each: left, top, right, bottom, then one value per kernel. For `enclosed` it is the index just past the rect's last descendant; for `snap` it is flags, 1 for the dragged element's parent or a rect inside it, plus 2 for the parent itself. A call with more rects reads the first 65,536.
- Output of `mm_enclosed`: the indices of the enclosed rects; it returns how many.
- Output of `mm_snap`: seven floats for x, then seven for y: the candidate's index (-1 for none), the two edges (0 start, 1 center, 2 end), the guide's position, where its line starts and ends, and the distance to snap by. It returns 1 for an x guide plus 2 for a y guide.

Everything else is safe Rust over slices. `unsafe` appears only in the `mm_*` functions that turn the buffers into slices.

## Test and rebuild

Run commands from this folder: `rust-toolchain.toml` pins the compiler, and rustup installs it on first use.

```sh
cargo test          # the kernels' unit tests, natively
cargo clippy --all-targets
pnpm engine         # from the repository root: rebuilds the .wasm into src/engine.wasm.ts
pnpm test           # from the root: the .wasm against the JavaScript kernels on 1,000 random scenes
pnpm bench:engine   # JavaScript against WebAssembly at 200, 5,000 and 50,000 rects
```

`src/engine.wasm.ts` is generated and committed, so `pnpm build` needs no Rust. After changing `src/lib.rs`, change `createJsEngine` the same way, run `pnpm engine`, and commit both.
