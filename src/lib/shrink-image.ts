/**
 * Crops a picked image to a centred square and shrinks it to `edge` px,
 * as a JPEG. Phone photos are several MB; a profile picture never shows
 * bigger than a few dozen pixels, so there's no reason to store more.
 * Browser only.
 */
export async function shrinkToSquareJpeg(file: Blob, edge: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("That image couldn't be read. Try a PNG or JPG.");
  });
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const out = Math.min(edge, side);
    const canvas = document.createElement("canvas");
    canvas.width = out;
    canvas.height = out;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser can't prepare the image.");
    // JPEG has no transparency: paint white under a transparent PNG.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out, out);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      out,
      out,
    );
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("This browser can't prepare the image."))),
        "image/jpeg",
        0.88,
      ),
    );
  } finally {
    bitmap.close();
  }
}
