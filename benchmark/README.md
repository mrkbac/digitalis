# Digitalis Benchmarking

Benchmarks are specific combinations of layout and synthetic data playback. When a benchmark is opened, playback automatically starts and summary results are printed to the developer console.

## Instructions

Run a dev or prod build and open a benchmark URL from `benchmarks.txt`.

`pnpm benchmark:serve` to start the benchmark dev build.

`pnpm benchmark:build:prod` followed by `npx serve -p 8080 benchmark/.webpack`.

## Point raster GPU benchmark

`?bench=point-raster` draws one 262k-point lidar scan with the 3D panel's point raster while the camera orbits, and times each frame until the GPU finishes it. `point-raster-bench.ts` runs it in Chromium at a phone's screen size (412x915 CSS pixels at a pixel ratio of 3) and compares two builds (build the base commit with this checkout's `benchmark/` copied in):

```sh
pnpm benchmark:build:prod
node benchmark/point-raster-bench.ts --dir benchmark/.webpack --base-dir <base build>/benchmark/.webpack
```

Without a GPU, WebGPU runs on SwiftShader (on the CPU): compare builds on one machine, never against fixed numbers. `?scenario=lidarscan` opens the same scan in the full app to try it by hand.
