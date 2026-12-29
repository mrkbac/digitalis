// SPDX-License-Identifier: MPL-2.0

import {
  RefObject,
  Suspense,
  SyntheticEvent,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

// Not part of startup: it decodes and draws messages
const TopicPeekCard = lazy(async () => ({
  default: (await import("@digitalis/suite-base/components/TopicList/TopicPeekCard")).TopicPeekCard,
}));

/** How long the pointer rests on a topic until its values show, and until they follow to another. */
const OPEN_DELAY_MS = 500;
const SWITCH_DELAY_MS = 200;
/** How long the pointer may take from the list to the card. */
const CLOSE_DELAY_MS = 250;

type Peek = { topicName: string; row: HTMLElement; isTouch: boolean };

function topicRowAt(target: EventTarget | null): Omit<Peek, "isTouch"> | undefined {
  const row = (target as Element | null)?.closest<HTMLElement>('[data-testid="topic-row"]');
  const topicName = row?.querySelector<HTMLElement>("[data-topic]")?.dataset.topic;
  return row && topicName != undefined ? { row, topicName } : undefined;
}

/**
 * Shows a topic in its panel while the pointer rests on its row, or after a tap on it. Listens
 * on the list instead of in each row, so that the rows don't render when it comes and goes.
 */
export function TopicPeek({
  containerRef,
  rows,
}: {
  containerRef: RefObject<HTMLElement | null>;
  /** When they change, an element can show another topic: the peek ends */
  rows: readonly unknown[];
}): React.JSX.Element | undefined {
  const [peek, setPeek] = useState<Peek>();
  const shownRef = useRef<Peek>(undefined);
  // React passes on events of the panel's own menus and dialogs too, before the document gets them
  const cardEventRef = useRef<Event>(undefined);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return undefined;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hoveredRow: HTMLElement | undefined;
    let isTouch = false;
    let hasEntered = false;

    const show = (next: Peek | undefined) => {
      clearTimeout(timer);
      hasEntered = false;
      shownRef.current = next;
      setPeek(next);
    };
    const hide = () => {
      show(undefined);
    };

    container.addEventListener(
      "pointerover",
      (event) => {
        const target = topicRowAt(event.target);
        if (event.pointerType === "touch" || (target && target.row === hoveredRow)) {
          return;
        }
        hoveredRow = target?.row;
        clearTimeout(timer);
        if (!target) {
          hide();
        } else if (event.buttons === 0) {
          timer = setTimeout(
            () => {
              show({ ...target, isTouch: false });
            },
            shownRef.current ? SWITCH_DELAY_MS : OPEN_DELAY_MS,
          );
        }
      },
      { signal },
    );
    container.addEventListener(
      "pointerleave",
      (event) => {
        // A finger that is lifted leaves too; its tap comes after that
        if (event.pointerType !== "touch") {
          hoveredRow = undefined;
          clearTimeout(timer);
          timer = setTimeout(hide, CLOSE_DELAY_MS);
        }
      },
      { signal },
    );
    container.ownerDocument.addEventListener(
      "pointerover",
      (event) => {
        if (event === cardEventRef.current) {
          clearTimeout(timer);
          hasEntered = true;
        } else if (hasEntered && !container.contains(event.target as Node)) {
          clearTimeout(timer);
          timer = setTimeout(hide, CLOSE_DELAY_MS);
        }
      },
      { signal },
    );
    // What the pointer does next needs the room, or the rows move away under it
    for (const type of ["scroll", "dragstart", "contextmenu", "dblclick"]) {
      container.addEventListener(type, hide, { signal });
    }

    container.ownerDocument.addEventListener(
      "pointerdown",
      (event) => {
        isTouch = event.pointerType === "touch";
      },
      { signal, capture: true },
    );
    container.ownerDocument.addEventListener(
      "pointerdown",
      (event) => {
        // Taps on the row and on the card end it with their click: without the card, the click would
        // go to the row below it
        const isOutside =
          topicRowAt(event.target)?.row !== shownRef.current?.row && event !== cardEventRef.current;
        if (isTouch && shownRef.current && isOutside) {
          hide();
        }
      },
      { signal },
    );
    container.addEventListener(
      "click",
      (event) => {
        const target = topicRowAt(event.target);
        if (isTouch && target) {
          const button = (event.target as Element).closest("button");
          if (!button) {
            show(target.row === shownRef.current?.row ? undefined : { ...target, isTouch });
          } else if (button.ariaHasPopup != undefined) {
            // Its menu needs the room; the step buttons go on showing the values
            hide();
          }
        }
      },
      { signal },
    );
    return () => {
      controller.abort();
      hide();
    };
  }, [containerRef, rows]);

  const close = useCallback(() => {
    shownRef.current = undefined;
    setPeek(undefined);
  }, []);
  const onPointerEvent = useCallback((event: SyntheticEvent) => {
    cardEventRef.current = event.nativeEvent;
  }, []);

  return peek ? (
    <Suspense fallback={undefined}>
      <TopicPeekCard
        key={peek.topicName}
        topicName={peek.topicName}
        anchorEl={peek.row}
        isTouch={peek.isTouch}
        onClose={close}
        onPointerEvent={onPointerEvent}
      />
    </Suspense>
  ) : undefined;
}
