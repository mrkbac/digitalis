// SPDX-License-Identifier: MPL-2.0

import { Button, DialogActions, DialogContent, DialogTitle, TextField } from "@mui/material";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Dialog } from "@digitalis/suite-base/components/BackClosable";

import type { LngLat } from "./geo";
import { parsePosition } from "./goTo";

type Props = {
  onClose: () => void;
  onGoTo: (position: LngLat) => void;
};

/** Asks for coordinates or a plus code to show on the map. */
export function GoToDialog({ onClose, onGoTo }: Props): React.JSX.Element {
  const { t } = useTranslation("mapGoTo");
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
        <DialogTitle>{t("title")}</DialogTitle>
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
            helperText={t(shownError ?? "hint")}
            slotProps={{
              htmlInput: { "aria-label": t("label"), autoComplete: "off", spellCheck: false },
            }}
          />
        </DialogContent>
        <DialogActions>
          <Button color="inherit" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="submit" variant="contained" disabled={text.trim() === ""}>
            {t("go")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
