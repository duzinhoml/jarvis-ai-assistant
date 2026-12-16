import { upload } from "@canva/asset";
import { openDesign } from "@canva/design";
import type { EditorData } from "./editor-data";
import { planTemplateChanges, TemplateValidationError } from "./template-plan";

export const MAX_PHOTO_BYTES = 7 * 1024 * 1024;

const readPhoto = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Photo could not be read."));
    reader.onerror = reader.onabort = () =>
      reject(new Error("Photo could not be read."));
    reader.readAsDataURL(file);
  });

export const applyPhotoBackground = async (file: File, data: EditorData) => {
  if (
    file.size <= 0 ||
    file.size > MAX_PHOTO_BYTES ||
    !["image/jpeg", "image/png"].includes(file.type)
  ) {
    throw new TemplateValidationError(
      "Choose a JPG or PNG up to 7 MB. Nothing was changed.",
    );
  }
  let pageId: unknown;
  await openDesign({ type: "current_page" }, async (session) => {
    planTemplateChanges(session.page, data, true);
    if (session.page.type !== "absolute" || !session.page.background)
      throw new TemplateValidationError(
        "This page does not support a photo background. Nothing was changed.",
      );
    pageId = session.page.id;
  });
  const url = await readPhoto(file);
  if (url.length > 10 * 1024 * 1024)
    throw new TemplateValidationError(
      "The photo is too large to upload. Choose a smaller JPG or PNG.",
    );
  const asset = await upload({
    type: "image",
    mimeType: file.type as "image/jpeg" | "image/png",
    url,
    thumbnailUrl: url,
    aiDisclosure: "none",
  });
  await asset.whenUploaded();
  await openDesign({ type: "current_page" }, async (session) => {
    planTemplateChanges(session.page, data, true);
    if (
      session.page.type !== "absolute" ||
      session.page.id !== pageId ||
      !session.page.background
    ) {
      throw new TemplateValidationError(
        "The page changed during upload. The photo may be in your uploads, but no background was applied.",
      );
    }
    session.page.background.mediaContainer.set({
      type: "image",
      imageRef: asset.ref,
      flipX: false,
      flipY: false,
    });
    await session.sync();
  });
};
