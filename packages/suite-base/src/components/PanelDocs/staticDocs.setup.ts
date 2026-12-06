// SPDX-License-Identifier: MPL-2.0

import rootPackage from "../../../../../package.json";

// Pre-rendered pages must match what the browser hydrates them with: the real product name, not
// the tests' one.
Object.assign(globalThis, { LICHTBLICK_PRODUCT_NAME: rootPackage.productName });
