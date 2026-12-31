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
pnpm benchmark:point-raster --dir benchmark/.webpack --base-dir <base build>/benchmark/.webpack
```

Without a GPU, WebGPU runs on SwiftShader (on the CPU): compare builds on one machine, never against fixed numbers. `?scenario=lidarscan` opens the same scan in the full app to try it by hand.

## Point tiles check

`?bench=point-tiles` draws decayed scans by tiles and point by point, and compares the pictures, the flicker while the camera moves (`&steps=3`) and the time. `&scans=`, `&budget=` (points to draw, several with commas), `&page=` (points per page of the history), `&alone` (skip drawing every point, so nothing is compared), `&views=street,above,far`, `&filter={z>1}`, `&still` (repeat one scan), `&width=`, `&height=` and `&dpr=` change the run; `&positions=<url>&counts=<url>` loads recorded scans.
