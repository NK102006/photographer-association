import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { MAX_PHOTO_BYTES, processPhoto } from "@/lib/photo";

const picture = (width = 900, height = 600) =>
  sharp({ create: { width, height, channels: 3, background: "#c84" } });

describe("processPhoto", () => {
  it.each(["jpeg", "png", "webp"] as const)("turns %s into a 480x480 WebP", async (format) => {
    const result = await processPhoto(await picture().toFormat(format).toBuffer());
    expect(await sharp(result!).metadata()).toMatchObject({ format: "webp", width: 480, height: 480 });
  });
  it("enlarges a tiny photo to the same size", async () => {
    const result = await processPhoto(await picture(1, 1).png().toBuffer());
    expect(await sharp(result!).metadata()).toMatchObject({ width: 480, height: 480 });
  });
  it("removes EXIF and GPS data", async () => {
    const input = await picture().jpeg()
      .withExif({ IFD0: { Copyright: "secret-owner" }, IFD3: { GPSLatitude: "23/1 1/1 1/1" } }).toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const metadata = await sharp((await processPhoto(input))!).metadata();
    expect([metadata.exif, metadata.xmp, metadata.icc, metadata.iptc]).toEqual([undefined, undefined, undefined, undefined]);
  });
  it("refuses other content, whatever it is called", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
    const gif = await picture(9, 9).gif().toBuffer();
    const cutOff = (await picture().jpeg().toBuffer()).subarray(0, 200);
    const pretend = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from("not a photo")]);
    for (const input of [Buffer.alloc(0), Buffer.from("hi"), svg, gif, cutOff, pretend]) {
      expect(await processPhoto(input)).toBeNull();
    }
  });
  it("accepts exactly 4 MB and refuses one byte more", async () => {
    const jpeg = await picture().jpeg().toBuffer();
    const padded = (size: number) => Buffer.concat([jpeg, Buffer.alloc(size - jpeg.length)]);
    expect(await processPhoto(padded(MAX_PHOTO_BYTES))).not.toBeNull();
    expect(await processPhoto(padded(MAX_PHOTO_BYTES + 1))).toBeNull();
  });
  it("refuses a small file that unpacks to a huge picture", async () => {
    const bomb = await picture(8000, 8000).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.length).toBeLessThan(MAX_PHOTO_BYTES);
    expect(await processPhoto(bomb)).toBeNull();
  });
});
