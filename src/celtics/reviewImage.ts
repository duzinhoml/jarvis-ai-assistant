import { createHash } from "node:crypto";
import { PNG } from "pngjs";

export const isPngSignature = (bytes: Uint8Array): boolean => {
  if (bytes.length < 8) return false;

  const signatures = [137, 80, 78, 71, 13, 10, 26, 10];

  return signatures.every((sig, index) => {
    return sig === bytes[index];
  });
};

export const readPngDimensions = (
  bytes: Uint8Array,
): { width: number; height: number } | null => {
  if (!isPngSignature(bytes) || bytes.length < 33) return null;

  const dataView = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  );

  if (dataView.getUint32(8, false) !== 13) return null;

  const signatures = [73, 72, 68, 82];

  if (
    !signatures.every((sig, index) => {
      return sig === bytes[12 + index];
    })
  ) {
    return null;
  }

  const width = dataView.getUint32(16, false);
  const height = dataView.getUint32(20, false);
  if (!width || !height) return null;

  return { width, height };
};

export const validateCelticsPostImage = (bytes: Uint8Array): void => {
  if (!bytes.length || bytes.length > 10_485_760)
    throw new Error("Choose a PNG no larger than 10 MB.");

  const dimensions = readPngDimensions(bytes);
  if (
    dimensions === null ||
    dimensions.width !== 1080 ||
    dimensions.height !== 1350
  ) {
    throw new Error(
      "Choose a 1080 × 1350 PNG exported from your Celtics scorecard.",
    );
  }

  try {
    PNG.sync.read(Buffer.from(bytes), { checkCRC: true });
  } catch (error) {
    throw new Error(
      "The PNG is damaged or incomplete. Export it again from Canva.",
    );
  }
};

export const getCelticsPostImageHash = (bytes: Uint8Array): string => {
  const hash = createHash("sha256").update(bytes);

  return hash.digest("hex");
};
