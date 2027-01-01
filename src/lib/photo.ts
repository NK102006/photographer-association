import sharp from "sharp";

export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

/** Checks the real file signature, so renamed files and SVG never reach the image library. */
function isSupported(b: Buffer) {
  const jpeg = b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  const png = b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const webp = b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
  return jpeg || png || webp;
}

const open = (input: Buffer) => sharp(input, { limitInputPixels: 50_000_000 }).rotate();
const acceptable = (input: Buffer) => input.length > 0 && input.length <= MAX_PHOTO_BYTES && isSupported(input);

/** Re-encodes to a 480px square WebP. This also drops GPS and all other metadata. */
export async function processPhoto(input: Buffer): Promise<Buffer | null> {
  if (!acceptable(input)) return null;
  try {
    return await open(input)
      .resize(480, 480, { fit: "cover", position: "attention" })
      .webp({ quality: 80 })
      .toBuffer();
  } catch {
    return null;
  }
}

export type PortfolioPhoto = { large: Buffer; small: Buffer; width: number; height: number };

/** The whole picture in two sizes, for the full screen and for the overview. Also drops all metadata. */
export async function processPortfolioPhoto(input: Buffer): Promise<PortfolioPhoto | null> {
  if (!acceptable(input)) return null;
  try {
    const { data: large, info } = await open(input)
      .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    const small = await sharp(large).resize(640, 640, { fit: "inside", withoutEnlargement: true }).webp({ quality: 74 }).toBuffer();
    return { large, small, width: info.width, height: info.height };
  } catch {
    return null;
  }
}
