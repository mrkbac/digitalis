// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { debouncePromise } from "@digitalis/den/async";
import type { OffscreenCanvasRenderer } from "@digitalis/suite-base/panels/Plot/OffscreenCanvasRenderer";
import type {
  ChartScales,
  Dataset,
  InteractionEvent,
  UpdateAction,
} from "@digitalis/suite-base/panels/Plot/types";
import { pinchEvents } from "@digitalis/suite-base/panels/Plot/utils/pinchEvents";
import type { PinchEvent } from "@digitalis/suite-base/util/listenForPinch";

import type { ChartDatasets } from "./types";

type Callbacks = {
  /** Called for new content, but not for gestures. Returns what to call once that is drawn. */
  onStart: () => () => void;
  onScales: (scales: ChartScales, opt: { userInteraction: boolean }) => void;
  onError: (error: unknown) => void;
};

/**
 * Sends changes to the chart's worker, one at a time. Changes made in the same task or while the
 * chart draws are combined, so it draws as rarely as possible when it falls behind.
 */
export class ChartUpdater {
  readonly #renderer: OffscreenCanvasRenderer;
  readonly #callbacks: Callbacks;
  #action: UpdateAction = { type: "update" };
  #datasets?: ChartDatasets;
  #scales?: ChartScales;
  #frame?: number;
  /** Ends the wait for the content that is sent next */
  #onFinish?: () => void;
  /** Ends the wait for the content that is drawn now */
  #onDrawn?: () => void;
  #isDestroyed = false;
  readonly #queueSend = debouncePromise(async () => {
    // Wait for the other changes of this task
    await Promise.resolve();
    await this.#send();
  });

  public constructor(renderer: OffscreenCanvasRenderer, callbacks: Callbacks) {
    this.#renderer = renderer;
    this.#callbacks = callbacks;
  }

  public update(action: Omit<UpdateAction, "type">): void {
    this.#startContent();
    Object.assign(this.#action, action);
    this.#queueSend();
  }

  public updateDatasets(datasets: ChartDatasets): void {
    this.#startContent();
    this.#datasets = datasets;
    this.#queueSend();
  }

  /** Drop the gestures that wait to be drawn: they would undo a reset of the view. */
  public dropGestures(): void {
    delete this.#action.interactionEvents;
  }

  public addInteractionEvent(event: InteractionEvent): void {
    (this.#action.interactionEvents ??= []).push(event);
    this.#queueSend();
  }

  /** Both fingers report their moves right before a frame: waiting for it draws them together. */
  public pinch(event: PinchEvent, boundingClientRect: { left: number; top: number }): void {
    for (const interaction of pinchEvents(event, boundingClientRect, "x")) {
      (this.#action.interactionEvents ??= []).push(interaction);
    }
    this.#frame ??= requestAnimationFrame(() => {
      this.#frame = undefined;
      this.#queueSend();
    });
  }

  public destroy(): void {
    this.#isDestroyed = true;
    if (this.#frame != undefined) {
      cancelAnimationFrame(this.#frame);
    }
    // The worker may be gone already and never answer
    this.#onDrawn?.();
    this.#onFinish?.();
  }

  #startContent(): void {
    if (!this.#isDestroyed) {
      this.#onFinish ??= this.#callbacks.onStart();
    }
  }

  async #send(): Promise<void> {
    const action = this.#action;
    const datasets = this.#datasets;
    this.#action = { type: "update" };
    this.#datasets = undefined;
    const hasAction = Object.keys(action).length > 1;
    if (this.#isDestroyed || (!hasAction && datasets == undefined)) {
      return;
    }
    this.#onDrawn = this.#onFinish;
    this.#onFinish = undefined;

    try {
      // Messages are handled in order, so the second call needn't wait for the first one's answer
      const [bounds, scales] = await Promise.all([
        hasAction
          ? this.#renderer.update({ ...action, datasetsFollow: datasets != undefined })
          : undefined,
        datasets
          ? this.#renderer.updateDatasets(datasets as Dataset[])
          : this.#renderer.getScales(),
      ]);
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (!this.#isDestroyed && !_.isEqual(scales, this.#scales)) {
        this.#scales = scales;
        this.#callbacks.onScales(scales, { userInteraction: bounds?.isMoved === true });
      }
    } catch (error: unknown) {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (!this.#isDestroyed) {
        this.#callbacks.onError(error);
      }
    } finally {
      // A failed update must not leave the message pipeline paused
      this.#onDrawn?.();
      this.#onDrawn = undefined;
    }
  }
}
