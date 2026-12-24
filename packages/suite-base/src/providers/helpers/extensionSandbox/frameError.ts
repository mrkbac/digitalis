// SPDX-License-Identifier: MPL-2.0

/** An error thrown in an extension's frame, as it is sent to the app */
export type FrameError = { name: string; message: string; stack: string };

export function toFrameError({ name, message, stack }: FrameError): Error {
  const error = new Error(message);
  error.name = name;
  error.stack = stack;
  return error;
}
