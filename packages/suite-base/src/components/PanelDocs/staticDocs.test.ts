// SPDX-License-Identifier: MPL-2.0

import { fillShell } from "./staticDocs";

it("fills the shell with escaped metadata, keeping `$` sequences as written", () => {
  const page = {
    title: "A & B",
    description: "Costs $$ and $&",
    styles: "<style>$'</style>",
    app: "$`",
  };
  expect(fillShell("<title>%TITLE%</title>%DESCRIPTION%</head><!--APP-->", page)).toBe(
    "<title>A &amp; B</title>Costs $$ and $&amp;<style>$'</style></head>$`",
  );
});
