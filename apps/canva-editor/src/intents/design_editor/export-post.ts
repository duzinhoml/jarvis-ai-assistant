import { getDesignMetadata, openDesign, requestExport } from "@canva/design";
import type { EditorData } from "./editor-data";
import { planTemplateChanges, TemplateValidationError } from "./template-plan";

export const exportPost = async (
  data: EditorData,
): Promise<string | undefined> => {
  const metadata = await getDesignMetadata();
  if (Array.from(metadata.pageMetadata).length !== 1) {
    throw new TemplateValidationError(
      "Use a scorecard copy with exactly one page before exporting.",
    );
  }
  await openDesign({ type: "current_page" }, async (session) => {
    const fields = planTemplateChanges(session.page, data, true);
    if (
      fields.some((field) => field.element.text.readPlaintext() !== field.value)
    ) {
      throw new TemplateValidationError(
        "Fill both score layers, the opponent, and date from this game's JSON before exporting.",
      );
    }
    if (
      session.page.type !== "absolute" ||
      session.page.background?.mediaContainer.ref?.type !== "image"
    ) {
      throw new TemplateValidationError(
        "Apply a game photo as the page background before exporting.",
      );
    }
  });
  const result = await requestExport({
    acceptedFileTypes: [{ type: "png", zipped: "never" }],
  });
  if (result.status === "aborted") return undefined;
  if (result.exportBlobs.length !== 1)
    throw new TemplateValidationError(
      "Expected one PNG. Export only the single scorecard page and try again.",
    );
  const url = new URL(result.exportBlobs[0]!.url);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new Error("Unsupported export link.");
  return url.href;
};
