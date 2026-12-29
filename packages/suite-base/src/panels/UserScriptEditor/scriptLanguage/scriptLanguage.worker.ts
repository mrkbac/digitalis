// SPDX-License-Identifier: MPL-2.0

import * as Comlink from "@foxglove/comlink";

import { createTypescriptLanguage } from "./typescriptLanguage";

Comlink.expose(createTypescriptLanguage());
