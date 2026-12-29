// SPDX-License-Identifier: MPL-2.0

import TextContent from "@digitalis/suite-base/components/TextContent";

import changelog from "../../../../../CHANGELOG.md";
import { changelogBody } from "./changelogBody";

/** The repository's CHANGELOG.md, bundled at build time. */
export default function Changelog(): React.JSX.Element {
  return <TextContent>{changelogBody(changelog)}</TextContent>;
}
