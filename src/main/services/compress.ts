import { nativeImage } from 'electron'

/** Words in a scan stay sharp at it; the files are a sixth of the PNGs. */
const QUALITY = 80

/** A picture as a JPEG, or as the PNG it is where that is no larger (a line of black text). */
export function compress(png: Uint8Array): Uint8Array {
  const jpeg = nativeImage.createFromBuffer(Buffer.from(png)).toJPEG(QUALITY)
  return jpeg.length > 0 && jpeg.length < png.length ? new Uint8Array(jpeg) : png
}
