// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import classes from "./PerspectiveButtonLabel.module.css";

/** The "3D" text the 2D/3D camera toggle shows in place of an icon. */
export default function PerspectiveButtonLabel(): React.JSX.Element {
  return <span className={classes.label}>3D</span>;
}
