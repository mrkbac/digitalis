// SPDX-License-Identifier: MPL-2.0

import { Alert, Button, Link, TextField, Typography } from "@mui/material";
import { ReactElement, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import Stack from "@lichtblick/suite-base/components/Stack";

import { Endpoint } from "./endpoints";
import { login } from "./openrouter";

/** Before a model can answer: log in with OpenRouter, paste a key, or pick or add your own server. */
export function LoginForm({
  onKey,
  reason,
  endpoints,
  onPickEndpoint,
  onAddEndpoint,
}: {
  onKey: (key: string) => void;
  /** Why the user is logged out, e.g. an expired key */
  reason: string | undefined;
  /** The user's own servers, which need no OpenRouter login */
  endpoints: Endpoint[];
  onPickEndpoint: (endpoint: Endpoint) => void;
  onAddEndpoint: () => void;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState(reason);
  const [waiting, setWaiting] = useState(false);
  // The app can't see the login window close, so the button stays clickable: a new click starts
  // over and the older attempt's outcome is ignored.
  const attempt = useRef(0);
  // A login finishing after the form is gone (a pasted key, then a logout) must not log in again.
  useEffect(
    () => () => {
      attempt.current++;
    },
    [],
  );
  return (
    <Stack gap={1.5} padding={2}>
      <Typography variant="body2">{t("intro")}</Typography>
      <Button
        variant="contained"
        onClick={() => {
          const current = ++attempt.current;
          setWaiting(true);
          setError(undefined);
          login().then(
            (key) => {
              if (current === attempt.current) {
                onKey(key);
              }
            },
            (err: unknown) => {
              if (current === attempt.current) {
                setWaiting(false);
                setError(err instanceof Error ? err.message : String(err));
              }
            },
          );
        }}
      >
        {t("login")}
      </Button>
      {waiting && (
        <Typography variant="body2" color="text.secondary">
          {t("waitingForLogin")}
        </Typography>
      )}
      {error != undefined && <Alert severity="warning">{error}</Alert>}
      <Typography variant="body2" color="text.secondary">
        {t("switchAccount")}{" "}
        <Link href="https://openrouter.ai" target="_blank" rel="noopener">
          {t("openOpenRouter")}
        </Link>
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t("privacy")}
      </Typography>
      <TextField
        label={t("pasteKey")}
        type="password"
        size="small"
        autoComplete="off"
        value={pasted}
        onChange={(event) => {
          setPasted(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && pasted.trim() !== "") {
            onKey(pasted.trim());
          }
        }}
      />
      <Typography variant="body2" color="text.secondary">
        {t("ownServerIntro")}
      </Typography>
      <Stack direction="row" gap={1} flexWrap="wrap">
        {endpoints.map((endpoint) => (
          <Button
            key={endpoint.id}
            variant="outlined"
            size="small"
            onClick={() => {
              onPickEndpoint(endpoint);
            }}
          >
            {t("useServer", { name: endpoint.name, model: endpoint.model })}
          </Button>
        ))}
        <Button variant="outlined" size="small" color="inherit" onClick={onAddEndpoint}>
          {t("addServer")}
        </Button>
      </Stack>
    </Stack>
  );
}
