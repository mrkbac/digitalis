// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useId } from "react";

import { APP_CONFIG } from "@digitalis/suite-base/constants/config";
import { SvgIcon, SvgIconProps } from "@digitalis/theme";

import { LOGO_MARK } from "./logoMark";

export function TraceMark(): React.JSX.Element {
  const maskId = useId();
  const { color, viewBox, shape, signal, gaps } = LOGO_MARK;
  return (
    <>
      <defs>
        <mask
          id={maskId}
          maskUnits="userSpaceOnUse"
          x="0"
          y="0"
          width={viewBox}
          height={viewBox}
          stroke="black"
          fill="none"
        >
          <rect width={viewBox} height={viewBox} fill="white" stroke="none" />
          <path {...signal} strokeLinejoin="round" />
          <path {...gaps} />
        </mask>
      </defs>
      <path fill={color} d={shape} mask={`url(#${maskId})`} />
    </>
  );
}

export function LichtblickLogo(props: SvgIconProps): React.JSX.Element {
  return (
    <SvgIcon viewBox={`0 0 ${LOGO_MARK.viewBox} ${LOGO_MARK.viewBox}`} {...props}>
      <title>{APP_CONFIG.productName}</title>
      <TraceMark />
    </SvgIcon>
  );
}
