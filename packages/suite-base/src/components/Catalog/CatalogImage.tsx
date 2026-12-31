// SPDX-License-Identifier: MPL-2.0

import { useEffect, useRef, useState } from "react";

import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

/**
 * Most recently shown last. More frames than all the clips on a screen have together, or they would
 * be loaded again in every loop: 50 clips of 120 frames, about 60 MB.
 */
const CACHE_LIMIT = 6000;
const objectUrls = new Map<string, Promise<string | undefined>>();

async function fetchImage(url: string): Promise<string | undefined> {
  try {
    const response = await proxiedFetch(url);
    // oxlint-disable-next-line @digitalis/no-object-url -- revoked once it is out of the cache
    return response.ok ? URL.createObjectURL(await response.blob()) : undefined;
  } catch {
    return undefined;
  }
}

async function objectUrlOf(url: string): Promise<string | undefined> {
  const image = objectUrls.get(url) ?? fetchImage(url);
  objectUrls.delete(url);
  objectUrls.set(url, image);
  if (objectUrls.size > CACHE_LIMIT) {
    const [oldestUrl, oldest] = objectUrls.entries().next().value!;
    objectUrls.delete(oldestUrl);
    void oldest.then((objectUrl) => {
      if (objectUrl != undefined) {
        URL.revokeObjectURL(objectUrl);
      }
    });
  }
  const loaded = await image;
  if (loaded == undefined && objectUrls.get(url) === image) {
    objectUrls.delete(url); // tried again the next time it is shown
  }
  return loaded;
}

/**
 * An image of a recording. Browsers block http:// images on an https page, so those load through
 * the proxy, one by one as they are shown.
 */
export function CatalogImage({
  src,
  className,
}: {
  src: string;
  className?: string;
}): React.JSX.Element {
  const isProxied = needsHttpProxy(src);
  const [loaded, setLoaded] = useState<string>();
  const requested = useRef(0);
  const shown = useRef(0);

  useEffect(() => {
    if (!isProxied) {
      return;
    }
    const number = ++requested.current;
    void objectUrlOf(src).then((url) => {
      // On a slow link frames arrive late, when the next one is due already; they still count
      if (url != undefined && number > shown.current) {
        shown.current = number;
        setLoaded(url);
      }
    });
  }, [src, isProxied]);

  return <img src={isProxied ? loaded : src} alt="" className={className} />;
}
