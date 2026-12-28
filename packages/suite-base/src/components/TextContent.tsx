// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { PropsWithChildren } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { Link } from "@digitalis/suite-base/ui";

import classes from "./TextContent.module.css";

function linkRenderer(linkProps: React.AnchorHTMLAttributes<HTMLAnchorElement>): React.JSX.Element {
  return (
    <Link variant="inherit" href={linkProps.href} rel="noopener noreferrer" target="_blank">
      {linkProps.children}
    </Link>
  );
}

export default function TextContent({ children }: PropsWithChildren): React.ReactElement | null {
  return (
    <div className={classes.root}>
      {typeof children === "string" ? (
        <Markdown remarkPlugins={[remarkGfm]} components={{ a: linkRenderer }}>
          {children}
        </Markdown>
      ) : (
        children
      )}
    </div>
  );
}
