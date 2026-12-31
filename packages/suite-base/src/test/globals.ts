// SPDX-License-Identifier: MPL-2.0

// Globals the webpack build injects with DefinePlugin
Object.assign(globalThis, {
  DIGITALIS_VERSION: "TEST",
  DIGITALIS_PRODUCT_NAME: "TestApp",
  DIGITALIS_REPOSITORY_URL: "https://github.com/mrkbac/digitalis",
  API_URL: "/",
});
