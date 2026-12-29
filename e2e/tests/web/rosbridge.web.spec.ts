// SPDX-License-Identifier: MPL-2.0

import { expect, test } from "@playwright/test";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";

/** What a rosbridge server and its rosapi node answer about one topic. */
const ANSWERS: Record<string, unknown> = {
  "/rosapi/topics_and_raw_types": {
    topics: ["/speed"],
    types: ["std_msgs/msg/Float64"],
    typedefs_full_text: ["float64 data"],
  },
  "/rosapi/nodes": { nodes: [] },
};

let server: WebSocketServer;

test.beforeEach(async () => {
  server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise((resolve) => server.once("listening", resolve));
  server.on("connection", (ws) => {
    ws.on("message", (data: Buffer) => {
      const { op, id, service } = JSON.parse(data.toString()) as {
        op: string;
        id?: string;
        service?: string;
      };
      if (op === "call_service" && service != undefined) {
        const values = ANSWERS[service] ?? {};
        ws.send(JSON.stringify({ op: "service_response", id, service, values, result: true }));
      }
    });
  });
});

test.afterEach(async () => {
  for (const client of server.clients) {
    client.terminate();
  }
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
});

// roslib opens the socket in a worker it makes from its own source text, which only works in a
// bundle that leaves that text alone: unit tests can't see it
test(
  "connects to a rosbridge server and lists its topics",
  {
    tag: "@smoke",
  },
  async ({ page }) => {
    const url = `ws://localhost:${(server.address() as AddressInfo).port}`;
    await page.goto(`/?ds=rosbridge-websocket&ds.url=${encodeURIComponent(url)}`);

    await expect(page.getByTestId("player-status-pill")).toHaveAttribute("aria-label", "Live");
    await page.getByTestId("topics-left").click();
    await expect(page.getByText("std_msgs/msg/Float64").first()).toBeVisible();
  },
);
