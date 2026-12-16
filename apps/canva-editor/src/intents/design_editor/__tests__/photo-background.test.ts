import { upload } from "@canva/asset";
import { openDesign } from "@canva/design";
import type { DesignEditing } from "@canva/design";
import { applyPhotoBackground } from "../photo-background";
import type { EditorData } from "../editor-data";

const data = { text: { boston: "115", opponent: "105", nickname: "NETS", date: "DEC 13, 2026" } } as EditorData;
const fixture = (filled = false) => {
  const text = (value: string, left: number) => ({ type: "text", locked: false, rotation: 0, top: 1100, left, width: 286,
    text: { readPlaintext: () => value, replaceText: jest.fn() } });
  const elements = [text(filled ? "115" : "444", 180), text(filled ? "115" : "444", 181),
    text(filled ? "105" : "444", 640), text(filled ? "105" : "444", 641),
    text(filled ? "NETS" : "OPPONENT", 640), text(filled ? "DEC 13, 2026" : "SEP 27, 2020", 400), text("FINAL", 400)];
  const set = jest.fn(), sync = jest.fn().mockResolvedValue(undefined);
  const page = { type: "absolute", id: "test-page", locked: false, dimensions: { width: 1080, height: 1350 },
    elements: { toArray: () => elements }, background: { mediaContainer: { set } } } as unknown as DesignEditing.Page;
  return { page, set, sync, elements };
};
const prepare = (filled = false, switchPage = false) => {
  const f = fixture(filled);
  let calls = 0;
  jest.mocked(openDesign).mockImplementation(async (_options, callback) => {
    calls++;
    const page = switchPage && calls === 2 ? { ...f.page, id: "other-page" } : f.page;
    await callback({ page, sync: f.sync } as unknown as Parameters<typeof callback>[0]);
  });
  jest.mocked(upload).mockResolvedValue({ ref: "test-photo", whenUploaded: jest.fn().mockResolvedValue(undefined) } as unknown as Awaited<ReturnType<typeof upload>>);
  return f;
};
beforeEach(() => { jest.resetAllMocks(); });

it.each([false, true])("applies only the background on a matching scorecard (filled=%s)", async filled => {
  const f = prepare(filled);
  await applyPhotoBackground(new File(["image"], "game.png", { type: "image/png" }), data);
  expect(upload).toHaveBeenCalledWith(expect.objectContaining({ type: "image", mimeType: "image/png", aiDisclosure: "none", url: expect.stringMatching(/^data:image\/png;base64,/) }));
  expect(f.set).toHaveBeenCalledWith({ type: "image", imageRef: "test-photo", flipX: false, flipY: false });
  expect(f.sync).toHaveBeenCalledTimes(1);
  f.elements.forEach(element => expect(element.text.replaceText).not.toHaveBeenCalled());
});
it("does not apply the background when upload fails", async () => {
  const f = prepare();
  jest.mocked(upload).mockRejectedValue(new Error("unavailable"));
  await expect(applyPhotoBackground(new File(["image"], "game.png", { type: "image/png" }), data)).rejects.toThrow();
  expect(f.set).not.toHaveBeenCalled();
  expect(f.sync).not.toHaveBeenCalled();
});
it("does not apply the background after a page switch", async () => {
  const f = prepare(false, true);
  await expect(applyPhotoBackground(new File(["image"], "game.png", { type: "image/png" }), data)).rejects.toThrow("page changed");
  expect(f.set).not.toHaveBeenCalled();
});
it("rejects a different game's filled scorecard before uploading", async () => {
  const f = prepare(true);
  await expect(applyPhotoBackground(new File(["image"], "game.png", { type: "image/png" }), { text: { ...data.text, boston: "116" } } as EditorData)).rejects.toThrow();
  expect(upload).not.toHaveBeenCalled();
  expect(f.set).not.toHaveBeenCalled();
});
