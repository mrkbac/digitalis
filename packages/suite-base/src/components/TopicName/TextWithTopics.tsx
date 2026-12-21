// SPDX-License-Identifier: MPL-2.0

import { MessagePathName } from "./MessagePathName";
import { TopicName } from "./TopicName";

type Props = {
  text: string;
  /**
   * Names of the current topics. A word that is one of them is drawn as a whole topic, since a
   * topic such as `/camera.front` would otherwise read as the path `/camera` plus a field.
   */
  topicNames?: ReadonlySet<string>;
};

/**
 * Free text such as a panel title ("Publish /cmd_vel") with every word that starts with "/"
 * drawn as a colored topic or message path. Other words stay plain.
 */
export function TextWithTopics({ text, topicNames }: Props): React.JSX.Element {
  // A topic may contain spaces ("/camera front"), so a title that is a whole topic stays whole
  if (topicNames?.has(text) === true) {
    return <TopicName name={text} />;
  }
  return (
    <>
      {text.split(/(\s+)/).map((word, index) => {
        if (topicNames?.has(word) === true) {
          return <TopicName key={index} name={word} />;
        }
        return word.startsWith("/") ? <MessagePathName key={index} path={word} /> : word;
      })}
    </>
  );
}
