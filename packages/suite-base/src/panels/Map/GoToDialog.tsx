// SPDX-License-Identifier: MPL-2.0

import { useState } from "react";

import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import {
  Button,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from "@digitalis/suite-base/ui";

import type { LngLat } from "./geo";
import { parsePosition, type PositionError } from "./goTo";

const ERROR_TEXTS: Record<PositionError, string> = {
  outOfRange: "Latitude goes to ±90° and longitude to ±180°. Enter the latitude first.",
  shortPlusCode: "This plus code is shortened. Enter the full one, such as 8FVC9G8F+6X.",
  unreadable: "Not a position. Try 47.3769, 8.5417 or 8FVC9G8F+6X.",
};

type Props = {
  onClose: () => void;
  onGoTo: (position: LngLat) => void;
};

/** Asks for coordinates or a plus code to show on the map. */
export function GoToDialog({ onClose, onGoTo }: Props): React.JSX.Element {
  const [text, setText] = useState("");
  // Only once asked to go, so half-typed coordinates don't count as wrong
  const [isSubmitted, setIsSubmitted] = useState(false);
  const { position, error } = parsePosition(text);
  const shownError = isSubmitted ? error : undefined;

  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (position) {
            onGoTo(position);
            onClose();
          } else {
            setIsSubmitted(true);
          }
        }}
      >
        <DialogTitle>Go to coordinates</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setIsSubmitted(false);
            }}
            placeholder="47.3769, 8.5417"
            error={shownError != undefined}
            helperText={
              shownError
                ? ERROR_TEXTS[shownError]
                : "Latitude first, or a full plus code or a map link."
            }
            slotProps={{
              htmlInput: {
                "aria-label": "Coordinates or plus code",
                autoComplete: "off",
                spellCheck: false,
              },
            }}
          />
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={text.trim() === ""}>
            Go
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
