// SPDX-License-Identifier: MPL-2.0

import { MessagePathName } from "./MessagePathName";

/**
 * Free text such as a panel title ("Publish /cmd_vel") with every word that starts with "/"
 * drawn as a colored message path. Other words stay plain.
 */
export function TextWithTopics({ text }: { text: string }): React.JSX.Element {
  return (
    <>
      {text
        .split(/(\s+)/)
        .map((word, index) =>
          word.startsWith("/") ? <MessagePathName key={index} path={word} /> : word,
        )}
    </>
  );
}
