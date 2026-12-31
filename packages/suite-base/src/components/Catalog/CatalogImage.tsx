// SPDX-License-Identifier: MPL-2.0

import { useEffect, useRef, useState } from "react";

import { needsHttpProxy, proxiedFetch } from "@digitalis/suite-base/util/httpProxy";

/**
 * Most recently shown last. More frames than all the clips on a screen have together, or they would
 * be loaded again in every loop: 50 clips of 120 frames, about 60 MB.
 */
const CACHE_LIMIT = 6000;
const images = new Map<string, Promise<Blob | undefined>>();

async function fetchImage(url: string): Promise<Blob | undefined> {
  try {
    const response = await proxiedFetch(url);
    return response.ok ? await response.blob() : undefined;
  } catch {
    return undefined;
  }
}

async function loadImage(url: string): Promise<Blob | undefined> {
  const image = images.get(url) ?? fetchImage(url);
  images.delete(url);
  images.set(url, image);
  if (images.size > CACHE_LIMIT) {
    images.delete(images.keys().next().value!);
  }
  const loaded = await image;
  if (loaded == undefined && images.get(url) === image) {
    images.delete(url); // tried again the next time it is shown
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
  // The last frame that arrived, which stays until the next one does
  const [loaded, setLoaded] = useState<string>();
  const requested = useRef(0);
  const shown = useRef(0);
  const isMounted = useRef(false);
  const objectUrl = useRef<string>(undefined);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      if (objectUrl.current != undefined) {
        URL.revokeObjectURL(objectUrl.current);
      }
    };
  }, []);

  useEffect(() => {
    const number = ++requested.current;
    if (!isProxied) {
      shown.current = number;
      setLoaded(src);
      return;
    }
    void loadImage(src).then((image) => {
      // On a slow link frames arrive late, when the next one is due already; they still count
      if (image && number > shown.current && isMounted.current) {
        shown.current = number;
        const previous = objectUrl.current;
        // oxlint-disable-next-line @digitalis/no-object-url -- revoked with the next one or at the end
        objectUrl.current = URL.createObjectURL(image);
        setLoaded(objectUrl.current);
        if (previous != undefined) {
          URL.revokeObjectURL(previous);
        }
      }
    });
  }, [src, isProxied]);

  return <img src={isProxied ? loaded : src} alt="" className={className} />;
}
