// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import InfoIcon from "@mui/icons-material/Info";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { useTranslation } from "react-i18next";

import HoverableIconButton from "@digitalis/suite-base/components/HoverableIconButton";
import {
  openOneOffPanel,
  useOneOffPanels,
} from "@digitalis/suite-base/components/OneOffPanel/oneOffPanels";

/** Info button in the playback bar that opens the source info panel one-off. */
export function DataSourceInfoButton({ disabled }: { disabled: boolean }): React.JSX.Element {
  const { t } = useTranslation("dataSourceInfo");
  const open = useOneOffPanels((state) => state.open?.type === "SourceInfo");

  return (
    <HoverableIconButton
      size="small"
      title={t("dataSource")}
      aria-label={t("dataSource")}
      aria-haspopup="dialog"
      aria-expanded={open}
      disabled={disabled}
      icon={open ? <InfoIcon fontSize="small" /> : <InfoOutlinedIcon fontSize="small" />}
      activeIcon={<InfoIcon fontSize="small" />}
      onClick={(event) => {
        openOneOffPanel("SourceInfo", event.currentTarget);
      }}
    />
  );
}
