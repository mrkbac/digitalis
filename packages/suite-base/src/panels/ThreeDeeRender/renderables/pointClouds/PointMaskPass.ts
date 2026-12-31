// SPDX-License-Identifier: MPL-2.0

import { Break, Fn, If, Loop, instanceIndex, storage, uint, uniform, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";

import { writePointWords, type PointLayout } from "@digitalis/message-path";

import type { FilterShader, ReadField, ReadFrame, ShaderCode } from "./filterShader";

type Uint = THREE.Node<"uint">;
type UintUniform = THREE.UniformNode<"uint", number>;

/** What a filter reads and writes on the GPU */
export type PointMaskBuffers = {
  positions: THREE.StorageBufferAttribute;
  /** The words of the `storedFields` of each point */
  fields: THREE.StorageBufferAttribute | undefined;
  /** The scan of each point, 16 bits for each; undefined if all are of the first */
  slots: THREE.StorageBufferAttribute | undefined;
  /** For each scan the 3 rows (vec4) of each of the shader's `frames` */
  frames: THREE.StorageBufferAttribute | undefined;
  mask: THREE.StorageBufferAttribute;
};

/** Points to test, or to show without a test */
type MaskRange = { start: number; count: number; showsAll: boolean };

const AXES = ["x", "y", "z"];

/** Whether the mask `words` hides point `i` */
export function isMasked(
  words: THREE.StorageBufferNode<"uint">,
  i: THREE.Node<"uint">,
): THREE.Node<"bool"> {
  return uint(words.element(i.shiftRight(5)))
    .shiftRight(i.bitAnd(31))
    .bitAnd(1)
    .equal(0);
}

/** The scan slot of point `i`, of which `slots` has two in each word */
export function slotOf(
  slots: THREE.StorageBufferNode<"uint">,
  i: THREE.Node<"uint">,
): THREE.Node<"uint"> {
  return uint(slots.element(i.shiftRight(1)))
    .shiftRight(i.bitAnd(1).mul(16))
    .bitAnd(0xffff);
}

/** The fields a shader reads that are not in the position buffer, in the order they are stored */
export function storedFields(shader: ShaderCode<unknown>): string[] {
  return shader.fields.filter((name) => !AXES.includes(name));
}

/** The same for shaders with the same `writeStoredFields` */
export function storedKey(shader: ShaderCode<unknown>): string {
  return storedFields(shader)
    .map((name) => `${name}:${shader.types.get(name)}`)
    .join();
}

/** Writes the fields `shader` reads to `out`, which has room for them. Returns whether it has all. */
export function writeStoredFields(
  shader: ShaderCode<unknown>,
  layout: PointLayout,
  out: Uint32Array,
): boolean {
  const fields = storedFields(shader).map((name) => ({ name, type: shader.types.get(name)! }));
  return writePointWords(layout, fields, out);
}

/**
 * Filters points on the GPU: a compute shader sets one bit per point, for whatever draws the points
 * to read. It only runs for points that are new or when the filter changed, not in every frame.
 */
export class PointMaskPass {
  #shader: FilterShader;
  #params: UintUniform[] = [];
  readonly #start = uniform(0, "uint");
  readonly #end = uniform(0, "uint");
  readonly #showsAll = uniform(0, "uint");
  #kernel: THREE.ComputeNode | undefined;
  /** What the kernel was built for */
  #built: (PointMaskBuffers & { key: string }) | undefined;
  #queue: MaskRange[] = [];

  public constructor(shader: FilterShader) {
    this.#shader = shader;
  }

  public setShader(shader: FilterShader): void {
    this.#shader = shader;
  }

  public shader(): FilterShader {
    return this.#shader;
  }

  /** Tests points [start, start + count) before the next frame, or shows them all */
  public queue(start: number, count: number, { showsAll }: { showsAll: boolean }): void {
    if (count <= 0) {
      return;
    }
    const last = this.#queue.at(-1);
    if (last?.showsAll === showsAll && last.start + last.count === start) {
      last.count += count;
    } else {
      this.#queue.push({ start, count, showsAll });
    }
  }

  public clearQueue(): void {
    this.#queue = [];
  }

  public queued(): readonly Readonly<MaskRange>[] {
    return this.#queue;
  }

  public run(renderer: THREE.WebGPURenderer, buffers: PointMaskBuffers): void {
    if (this.#queue.length === 0) {
      return;
    }
    const kernel = this.#kernelFor(buffers);
    for (const [index, param] of this.#params.entries()) {
      param.value = this.#shader.params[index]!;
    }
    for (const { start, count, showsAll } of this.#queue) {
      this.#start.value = start;
      this.#end.value = start + count;
      this.#showsAll.value = Number(showsAll);
      const words = Math.ceil((start + count) / 32) - Math.floor(start / 32);
      void renderer.compute(kernel, words);
    }
    this.#queue = [];
  }

  public dispose(): void {
    this.#kernel?.dispose();
    this.#kernel = undefined;
    this.#built = undefined;
    this.#queue = [];
  }

  #kernelFor(buffers: PointMaskBuffers): THREE.ComputeNode {
    const { positions, fields, slots, frames, mask } = buffers;
    const { key } = this.#shader;
    const built = this.#built;
    if (
      this.#kernel &&
      built?.key === key &&
      built.positions === positions &&
      built.fields === fields &&
      built.slots === slots &&
      built.frames === frames &&
      built.mask === mask
    ) {
      return this.#kernel;
    }
    const old = this.#kernel;
    this.#built = { ...buffers, key };
    this.#params = this.#shader.params.map((value) => uniform(value, "uint"));
    this.#kernel = this.#build(buffers);
    old?.dispose();
    return this.#kernel;
  }

  #build({ positions, fields, slots, frames, mask }: PointMaskBuffers): THREE.ComputeNode {
    const shader = this.#shader;
    const params = this.#params;
    const start = this.#start;
    const end = this.#end;
    const xyz = storage(positions, "uint").toReadOnly();
    const words = fields && storage(fields, "uint").toReadOnly();
    const stored = storedFields(shader);
    const bits = storage(mask, "uint");
    const rowsPerScan = shader.frames.length * 3;
    const slotWords = rowsPerScan > 0 && slots ? storage(slots, "uint").toReadOnly() : undefined;
    const rows = rowsPerScan > 0 && frames ? storage(frames, "vec4").toReadOnly() : undefined;
    const readFrameOf = (i: Uint): ReadFrame => {
      const slot = slotWords ? slotOf(slotWords, i).toVar() : uint(0);
      return (frame, axis) => vec4(rows!.element(slot.mul(rowsPerScan).add(frame * 3 + axis)));
    };
    const readFieldOf =
      (i: Uint): ReadField =>
      (name) => {
        const axis = AXES.indexOf(name);
        return axis >= 0
          ? uint(xyz.element(i.mul(3).add(axis)))
          : uint(words!.element(i.mul(stored.length).add(stored.indexOf(name))));
      };
    // Each invocation writes one word, the bits of 32 points
    return Fn(() => {
      const at = start.shiftRight(5).add(instanceIndex).toVar();
      // The dispatch is rounded up to whole workgroups
      If(at.shiftLeft(5).lessThan(end), () => {
        const word = uint(0).toVar();
        const tested = uint(0).toVar();
        Loop({ start: uint(0), end: uint(32), type: "uint", condition: "<" }, ({ i: bit }) => {
          const i = at.shiftLeft(5).add(bit).toVar();
          If(i.greaterThanEqual(end), () => {
            Break();
          });
          If(i.greaterThanEqual(start), () => {
            tested.assign(tested.bitOr(uint(1).shiftLeft(bit)));
            const matches = shader.build(readFieldOf(i), (index) => params[index]!, readFrameOf(i));
            If(this.#showsAll.equal(1).or(matches), () => {
              word.assign(word.bitOr(uint(1).shiftLeft(bit)));
            });
          });
        });
        // Other points in this word keep their bits
        const others = uint(bits.element(at)).bitAnd(tested.bitNot());
        bits.element(at).assign(others.bitOr(word));
      });
    })().computeKernel();
  }
}
