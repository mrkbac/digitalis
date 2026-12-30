// SPDX-License-Identifier: MPL-2.0

import { useEffect, useState } from "react";

import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

/** Most recently shown last. More than any screen shows at once, so evicted ones aren't in use. */
const CACHE_LIMIT = 1000;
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

  useEffect(() => {
    if (!isProxied) {
      return;
    }
    let cancelled = false;
    void objectUrlOf(src).then((url) => {
      if (!cancelled && url != undefined) {
        setLoaded(url); // until then the frame before stays
      }
    });
    return () => {
      cancelled = true;
    };
  }, [src, isProxied]);

  return <img src={isProxied ? loaded : src} alt="" className={className} />;
}
