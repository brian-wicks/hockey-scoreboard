import { type CSSProperties, useEffect, useState } from "react";

/** The logo's size on the overlay, and how far it hangs past the end of the scoreboard. */
export const LOGO_SIZE_PX = 80;
export const LOGO_OVERHANG_PX = LOGO_SIZE_PX / 2;
/** The scoreboard bar's height (h-14). */
export const BOARD_HEIGHT_PX = 56;

// Drawn at twice the size so the cut edge stays sharp on high-density screens.
const SCALE = 2;
// "Fully opaque", allowing for compression noise.
const OPAQUE_ALPHA = 250;

/**
 * For each row of the scoreboard's end, how far the board should reach towards the logo:
 * it stops at the first fully opaque pixel of the logo, so it never shows outside the
 * logo's shape. Works on the logo as drawn: `alpha` is a width × height alpha channel of
 * the logo box, with the board's edge running down its middle.
 *
 * Returns, per board row, the cut position counted from the board's edge (0) towards its
 * inside (width / 2). Rows where the logo has no solid pixel (above and below a short
 * logo, or between a crest's ears) take the cut of the nearest row that does, so the
 * board's end runs straight on from the logo's outline. All nulls means the logo has no
 * solid pixels next to the board at all.
 */
export function findEdgeCuts(
  alpha: Uint8ClampedArray | number[],
  width: number,
  height: number,
  boardTop: number,
  boardHeight: number,
  side: "home" | "away",
): Array<number | null> {
  const half = width / 2;
  const cuts: Array<number | null> = [];
  for (let row = 0; row < boardHeight; row += 1) {
    const y = row + boardTop;
    let cut: number | null = null;
    if (y >= 0 && y < height) {
      // Walk from the board's inside out towards its edge and stop at the first solid pixel.
      for (let step = half - 1; step >= 0; step -= 1) {
        const x = side === "home" ? half + step : half - 1 - step;
        if (alpha[y * width + x] >= OPAQUE_ALPHA) {
          cut = step;
          break;
        }
      }
    }
    cuts.push(cut);
  }
  return fillFromNearestRow(cuts);
}

function fillFromNearestRow(cuts: Array<number | null>): Array<number | null> {
  const known = cuts.flatMap((cut, row) => (cut === null ? [] : [{ cut, row }]));
  if (known.length === 0) return cuts;
  return cuts.map((cut, row) => {
    if (cut !== null) return cut;
    let best: { cut: number; distance: number } | null = null;
    for (const candidate of known) {
      const distance = Math.abs(candidate.row - row);
      // On a tie, cut further in, so less of the board shows.
      if (!best || distance < best.distance || (distance === best.distance && candidate.cut > best.cut)) {
        best = { cut: candidate.cut, distance };
      }
    }
    return best!.cut;
  });
}

/** Fetches a team's logo through this app's own server, as an image the page may read. */
export type FetchProxiedLogo = (side: "home" | "away", logo: string) => Promise<Blob>;

function imageFromUrl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

function isReadableDirectly(src: string) {
  if (src.startsWith("data:") || src.startsWith("blob:")) return true;
  try {
    return new URL(src, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Loads the logo so its pixels can be read. Logos on this site load as they are; logos
 * from other sites come through the server, because most hosts don't allow pages from
 * elsewhere to read their images.
 */
async function loadReadableImage(src: string, side: "home" | "away", fetchProxied?: FetchProxiedLogo) {
  if (isReadableDirectly(src)) return imageFromUrl(src);
  if (!fetchProxied) throw new Error("No way to read a logo from another site");
  // A data: address rather than a blob: one, because the app's Content Security Policy
  // allows data: images and not blob: ones.
  return imageFromUrl(await blobToDataUrl(await fetchProxied(side, src)));
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Draws the cut-off end of the board as a mask image: white where the board shows. */
async function buildEdgeMask(
  src: string,
  side: "home" | "away",
  fetchProxied?: FetchProxiedLogo,
): Promise<string | null> {
  const image = await loadReadableImage(src, side, fetchProxied);
  const size = LOGO_SIZE_PX * SCALE;
  const logoCanvas = document.createElement("canvas");
  logoCanvas.width = size;
  logoCanvas.height = size;
  const logoContext = logoCanvas.getContext("2d", { willReadFrequently: true });
  if (!logoContext || !image.naturalWidth || !image.naturalHeight) return null;

  // Same placement as object-fit: contain.
  const fit = Math.min(size / image.naturalWidth, size / image.naturalHeight);
  const drawWidth = image.naturalWidth * fit;
  const drawHeight = image.naturalHeight * fit;
  logoContext.drawImage(image, (size - drawWidth) / 2, (size - drawHeight) / 2, drawWidth, drawHeight);

  // Throws if the image can't be read after all.
  const pixels = logoContext.getImageData(0, 0, size, size).data;
  const alpha = new Uint8ClampedArray(size * size);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = pixels[i * 4 + 3];

  const boardHeight = BOARD_HEIGHT_PX * SCALE;
  const boardTop = (size - boardHeight) / 2;
  const cuts = findEdgeCuts(alpha, size, size, boardTop, boardHeight, side);
  if (cuts.every((cut) => cut === null)) return null;

  const half = size / 2;
  const maskCanvas = document.createElement("canvas");
  maskCanvas.width = half;
  maskCanvas.height = boardHeight;
  const maskContext = maskCanvas.getContext("2d");
  if (!maskContext) return null;
  maskContext.fillStyle = "#fff";
  cuts.forEach((cut, row) => {
    const visible = cut === null ? half : half - cut;
    // The board's inside is on the right of a home team's end and the left of an away team's.
    maskContext.fillRect(side === "home" ? half - visible : 0, row, visible, 1);
  });
  return maskCanvas.toDataURL();
}

export interface EdgeMasks {
  home?: string;
  away?: string;
}

/**
 * Styles that cut an element's ends to the shape of the logos hanging over them, so it
 * doesn't show past the logos' edges. Ends without a mask stay square.
 */
export function edgeMaskStyle({ home, away }: EdgeMasks): CSSProperties | undefined {
  if (!home && !away) return undefined;
  const edge = `${LOGO_OVERHANG_PX}px ${BOARD_HEIGHT_PX}px`;
  const images: string[] = [];
  const sizes: string[] = [];
  const positions: string[] = [];
  if (home) {
    images.push(`url(${home})`);
    sizes.push(edge);
    positions.push("left top");
  }
  if (away) {
    images.push(`url(${away})`);
    sizes.push(edge);
    positions.push("right top");
  }
  // The rest of the element, between the masked ends.
  images.push("linear-gradient(#000, #000)");
  sizes.push(`calc(100% - ${images.length - 1} * ${LOGO_OVERHANG_PX}px) 100%`);
  positions.push(home && away ? `${LOGO_OVERHANG_PX}px top` : home ? "right top" : "left top");

  const image = images.join(", ");
  const size = sizes.join(", ");
  const position = positions.join(", ");
  return {
    maskImage: image,
    maskSize: size,
    maskPosition: position,
    maskRepeat: "no-repeat",
    WebkitMaskImage: image,
    WebkitMaskSize: size,
    WebkitMaskPosition: position,
    WebkitMaskRepeat: "no-repeat",
  };
}

/**
 * A mask image that cuts the end of the scoreboard to the shape of a team's logo, for
 * edgeMaskStyle. Undefined until it's ready, or if the logo can't be read.
 */
export function useLogoEdgeMask(
  logo: string | undefined,
  side: "home" | "away",
  fetchProxied?: FetchProxiedLogo,
): string | undefined {
  const [mask, setMask] = useState<{ logo: string; url: string } | null>(null);

  useEffect(() => {
    if (!logo) return;
    let cancelled = false;
    buildEdgeMask(logo, side, fetchProxied)
      .then((url) => {
        if (!cancelled && url) setMask({ logo, url });
      })
      .catch(() => {
        // The logo can't be read, so the board keeps its square end.
      });
    return () => {
      cancelled = true;
    };
    // fetchProxied is left out on purpose: a new function each render mustn't refetch.
  }, [logo, side]);

  return logo && mask?.logo === logo ? mask.url : undefined;
}
