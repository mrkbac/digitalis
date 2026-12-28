// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  AudioFileIcon,
  DocumentIcon,
  FileIcon,
  ImageIcon,
  MovieIcon,
} from "@digitalis/theme/src/icons";

import { PreviewKind } from "./types";

/** Text previews show at most this many bytes. */
export const TEXT_PREVIEW_BYTES = 1024 * 1024;
/** Binary previews hex dump at most this many bytes; also how much is sniffed for text. */
export const HEX_PREVIEW_BYTES = 4096;

export const PREVIEW_ICONS: Record<PreviewKind, typeof ImageIcon> = {
  image: ImageIcon,
  video: MovieIcon,
  audio: AudioFileIcon,
  pdf: DocumentIcon,
  text: DocumentIcon,
  binary: FileIcon,
};
