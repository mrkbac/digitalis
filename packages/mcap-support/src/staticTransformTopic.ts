// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

/**
 * Whether a topic carries static transforms by naming convention (`tf_static`-style topics).
 * Kept free of dependencies so the 3D panel's settings can import it without the parsers.
 */
export function defaultIsStaticTransformTopic(topic: string): boolean {
  return topic.endsWith("tf_static") || topic.endsWith("static_transform");
}
