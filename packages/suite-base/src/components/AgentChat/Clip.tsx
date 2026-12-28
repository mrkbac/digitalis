// SPDX-License-Identifier: MPL-2.0

import { ReactElement, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import Stack from "@digitalis/suite-base/components/Stack";
import { Button } from "@digitalis/suite-base/ui";
import { downloadFiles } from "@digitalis/suite-base/util/download";
import { DownloadIcon } from "@digitalis/theme/src/icons";

import classes from "./Clip.module.css";

/** A recorded clip: loops like a GIF, and downloads as a video to share. */
export function Clip({
  video,
  downloadLabel,
}: {
  video: Blob;
  downloadLabel?: string;
}): ReactElement {
  const { t } = useTranslation("agentChat");
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    // oxlint-disable-next-line @digitalis/no-object-url -- revoked by this effect's cleanup
    const objectUrl = URL.createObjectURL(video);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [video]);

  return (
    <Stack alignItems="flex-start" gap={0.5}>
      {url != undefined && (
        <video className={classes.video} src={url} autoPlay loop muted playsInline controls />
      )}
      <Button
        size="small"
        startIcon={<DownloadIcon />}
        onClick={() => {
          const extension = video.type === "video/mp4" ? "mp4" : "webm";
          const stamp = new Date().toISOString().replace(/[:.]/g, "-");
          downloadFiles([{ blob: video, fileName: `clip-${stamp}.${extension}` }]);
        }}
      >
        {downloadLabel ?? t("downloadClip")}
      </Button>
    </Stack>
  );
}
