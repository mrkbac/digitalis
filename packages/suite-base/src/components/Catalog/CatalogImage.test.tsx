/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, render, waitFor } from "@testing-library/react";

import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

import { CatalogImage } from "./CatalogImage";

vi.mock("@digitalis/suite-base/util/httpProxy", () => ({
  needsHttpProxy: vi.fn(),
  proxiedFetch: vi.fn(),
}));

describe("CatalogImage", () => {
  const createObjectURL = vi.fn<() => string>();
  const revokeObjectURL = vi.fn<(url: string) => void>();
  const imageOf = (container: HTMLElement) => container.querySelector("img")!;

  beforeEach(() => {
    vi.mocked(proxiedFetch).mockReset();
    let count = 0;
    createObjectURL.mockReset().mockImplementation(() => `blob:${++count}`);
    URL.createObjectURL = createObjectURL;
    revokeObjectURL.mockReset();
    URL.revokeObjectURL = revokeObjectURL;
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
    const { container, rerender, unmount } = render(
      <CatalogImage src="http://robot.local/a.jpg" />,
    );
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

    expect(revokeObjectURL.mock.calls).toEqual([["blob:1"]]);

    rerender(<CatalogImage src="http://robot.local/a.jpg" />);
    await waitFor(() => {
      expect(imageOf(container).getAttribute("src")).toBe("blob:3");
    });
    expect(proxiedFetch).toHaveBeenCalledTimes(2);
    unmount();
    expect(revokeObjectURL.mock.calls).toEqual([["blob:1"], ["blob:2"], ["blob:3"]]);
  });

  it("keeps a frame the browser loaded until the next one arrives through the proxy", () => {
    vi.mocked(needsHttpProxy).mockImplementation((url) => url.startsWith("http:"));
    vi.mocked(proxiedFetch).mockReturnValue(new Promise(() => {}));
    const { container, rerender } = render(<CatalogImage src="https://example.com/direct.jpg" />);

    rerender(<CatalogImage src="http://robot.local/pending.jpg" />);

    expect(imageOf(container).getAttribute("src")).toBe("https://example.com/direct.jpg");
  });

  it("shows frames that arrive late, but never an older one after a newer one", async () => {
    vi.mocked(needsHttpProxy).mockReturnValue(true);
    const requests = [1, 2, 3].map(() => Promise.withResolvers<Response>());
    for (const { promise } of requests) {
      vi.mocked(proxiedFetch).mockReturnValueOnce(promise);
    }
    const { container, rerender } = render(<CatalogImage src="http://robot.local/1.jpg" />);
    rerender(<CatalogImage src="http://robot.local/2.jpg" />);
    rerender(<CatalogImage src="http://robot.local/3.jpg" />);

    requests[1]!.resolve(new Response("2"));
    await waitFor(() => {
      expect(imageOf(container).getAttribute("src")).toBe("blob:1");
    });
    requests[0]!.resolve(new Response("1"));
    await act(async () => {
      await requests[0]!.promise;
    });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(imageOf(container).getAttribute("src")).toBe("blob:1");
  });
});
