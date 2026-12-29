// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { ExtensionActionButton } from "@digitalis/suite-base/components/ExtensionsSettings/components/ExtensionActionButton/ExtensionActionButton";
import { ExtensionListProps } from "@digitalis/suite-base/components/ExtensionsSettings/components/ExtensionList/types";
import { useExtensionOperations } from "@digitalis/suite-base/components/ExtensionsSettings/hooks/useExtensionOperations";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { List, ListItem, ListItemButton, Typography } from "@digitalis/suite-base/ui";

import classes from "./ExtensionList.module.css";

/** A heading with its extensions below. Every text is shown in full, in as many lines as it takes. */
export default function ExtensionList({
  title,
  entries,
  installed,
  selectExtension,
}: Readonly<ExtensionListProps>): React.JSX.Element {
  const narrow = useNarrowWindow();
  const { handleInstall, handleUninstall, operationStatusOf, isOperating } =
    useExtensionOperations();

  return (
    <section>
      <Typography component="h3" variant="h6" className={classes.title}>
        {title}{" "}
        <Typography component="span" variant="body2" color="textSecondary">
          {entries.length}
        </Typography>
      </Typography>
      <List disablePadding>
        {entries.map((extension) => (
          <ListItem
            key={extension.id}
            disablePadding
            className={classes.item}
            data-testid="extension-list-entry"
          >
            <ListItemButton
              className={classes.entry}
              onClick={() => {
                selectExtension({ installed, entry: extension });
              }}
            >
              <div className={classes.heading}>
                <Typography component="span" variant="subtitle1">
                  {extension.name}
                </Typography>
                <Typography component="span" variant="body2" color="textSecondary">
                  {[extension.version, extension.publisher]
                    .filter(Boolean)
                    .join(" · ")
                    // Some publishers write "v1.0.0", others "1.0.0"
                    .replace(/^v(?=\d)/i, "")}
                </Typography>
              </div>
              {extension.description && (
                <Typography variant="body2" color="textSecondary">
                  {extension.description}
                </Typography>
              )}
            </ListItemButton>
            <div className={classes.action}>
              <ExtensionActionButton
                extension={extension}
                installed={installed}
                onAction={installed ? handleUninstall : handleInstall}
                isOperating={isOperating(extension.id)}
                operationStatus={operationStatusOf(extension.id)}
                variant="outlined"
                size={narrow ? "large" : "small"}
              />
            </div>
          </ListItem>
        ))}
      </List>
    </section>
  );
}
