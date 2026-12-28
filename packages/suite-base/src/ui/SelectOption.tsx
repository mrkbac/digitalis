// SPDX-License-Identifier: MPL-2.0

import { Select as BaseSelect } from "@base-ui/react/select";
import type { HTMLAttributes } from "react";

export function SelectOption({
  value,
  ...rest
}: HTMLAttributes<HTMLElement> & { value: unknown; disabled?: boolean }): React.JSX.Element {
  return <BaseSelect.Item {...rest} value={value} />;
}
