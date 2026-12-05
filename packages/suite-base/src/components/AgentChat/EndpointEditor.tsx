// SPDX-License-Identifier: MPL-2.0

import { ReactElement, useMemo } from "react";

import { useAppConfigurationValue } from "@lichtblick/suite-base/hooks/useAppConfigurationValue";

import { EndpointForm } from "./EndpointForm";
import { Endpoint, parseEndpoints } from "./endpoints";
import { ENDPOINT_SETTING, ENDPOINTS_SETTING, ZDR_SETTING } from "./settingKeys";

/**
 * The server form wired to the saved servers, for the chat and the settings alike: saving a server
 * keeps it and answers with it, removing it goes back to OpenRouter if it was in use.
 */
export function EndpointEditor({
  editing,
  onClose,
}: {
  /** The server to change, or "new" to add one */
  editing: Endpoint | "new";
  onClose: () => void;
}): ReactElement {
  const [endpointsJson, setEndpointsJson] = useAppConfigurationValue<string>(ENDPOINTS_SETTING);
  const [endpointId, setEndpointId] = useAppConfigurationValue<string>(ENDPOINT_SETTING);
  const [zdrOnly = false] = useAppConfigurationValue<boolean>(ZDR_SETTING);
  const endpoints = useMemo(() => parseEndpoints(endpointsJson), [endpointsJson]);
  const current = editing === "new" ? undefined : editing;
  const save = (next: Endpoint[]) => void setEndpointsJson(JSON.stringify(next));
  return (
    <EndpointForm
      initial={current}
      zdrOnly={zdrOnly}
      onCancel={onClose}
      onSave={(saved) => {
        save(
          current ? endpoints.map((e) => (e.id === saved.id ? saved : e)) : [...endpoints, saved],
        );
        void setEndpointId(saved.id);
        onClose();
      }}
      onDelete={
        current &&
        (() => {
          save(endpoints.filter((e) => e.id !== current.id));
          if (endpointId === current.id) {
            void setEndpointId(undefined);
          }
          onClose();
        })
      }
    />
  );
}
