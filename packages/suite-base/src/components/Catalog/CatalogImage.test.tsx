/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render, waitFor } from "@testing-library/react";

import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

import { CatalogImage } from "./CatalogImage";

vi.mock("@digitalis/suite-base/util/httpProxy", () => ({
  needsHttpProxy: vi.fn(),
  proxiedFetch: vi.fn(),
}));

describe("CatalogImage", () => {
  const imageOf = (container: HTMLElement) => container.querySelector("img")!;

  beforeEach(() => {
    vi.mocked(proxiedFetch).mockReset();
    let count = 0;
    URL.createObjectURL = vi.fn(() => `blob:${++count}`);
  });

  it("lets the browser load an image it can reach", () => {
    vi.mocked(needsHttpProxy).mockReturnValue(false);
    const { container } = render(<CatalogImage src="https://example.com/a.jpg" />);

    expect(imageOf(container).getAttribute("src")).toBe("https://example.com/a.jpg");
    expect(proxiedFetch).not.toHaveBeenCalled();
  });

  it("loads the others through the proxy once, and keeps the frame before until then", async () => {
    vi.mocked(needsHttpProxy).mockReturnValue(true);
    vi.mocked(proxiedFetch).mockResolvedValueOnce(new Response("a"));
    const { container, rerender } = render(<CatalogImage src="http://robot.local/a.jpg" />);
    expect(imageOf(container).hasAttribute("src")).toBe(false);
    await waitFor(() => {
      expect(imageOf(container).getAttribute("src")).toBe("blob:1");
    });

    const second = Promise.withResolvers<Response>();
    vi.mocked(proxiedFetch).mockReturnValueOnce(second.promise);
    rerender(<CatalogImage src="http://robot.local/b.jpg" />);
    expect(imageOf(container).getAttribute("src")).toBe("blob:1");
    second.resolve(new Response("b"));
    await waitFor(() => {
      expect(imageOf(container).getAttribute("src")).toBe("blob:2");
    });

    rerender(<CatalogImage src="http://robot.local/a.jpg" />);
    await waitFor(() => {
      expect(imageOf(container).getAttribute("src")).toBe("blob:1");
    });
    expect(proxiedFetch).toHaveBeenCalledTimes(2);
  });
});
