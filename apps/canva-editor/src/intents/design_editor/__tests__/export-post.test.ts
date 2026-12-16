import { getDesignMetadata, openDesign, requestExport } from "@canva/design";
import type { DesignEditing, DesignMetadata } from "@canva/design";
import { exportPost } from "../export-post";
import type { EditorData } from "../editor-data";

const data = { text: { boston: "115", opponent: "105", nickname: "NETS", date: "DEC 13, 2026" } } as EditorData;
const prepare = (placeholder = false, hasPhoto = true, pageCount = 1) => {
  const text = (value: string, left: number) => ({ type: "text", locked: false, rotation: 0, top: 1100, left, width: 286,
    text: { readPlaintext: () => value, replaceText: jest.fn() } });
  const elements = [text(placeholder ? "444" : "115", 180), text("115", 181), text("105", 640), text("105", 641),
    text("NETS", 640), text("DEC 13, 2026", 400), text("FINAL", 400)];
  const sync = jest.fn(), set = jest.fn();
  const page = { type: "absolute", locked: false, dimensions: { width: 1080, height: 1350 },
    elements: { toArray: () => elements }, background: { mediaContainer: { ref: hasPhoto ? { type: "image" } : undefined, set } } } as unknown as DesignEditing.Page;
  jest.mocked(getDesignMetadata).mockResolvedValue({ pageMetadata: Array.from({ length: pageCount }, () => ({})) } as unknown as DesignMetadata);
  jest.mocked(openDesign).mockImplementation(async (_options, callback) => {
    await callback({ page, sync } as unknown as Parameters<typeof callback>[0]);
  });
  jest.mocked(requestExport).mockResolvedValue({ status: "completed", exportBlobs: [{ url: "https://example.com/test.png" }] });
  return { elements, sync, set };
};
beforeEach(() => { jest.resetAllMocks(); });

it("requests one unzipped PNG without changing the design", async () => {
  const f = prepare();
  expect(await exportPost(data)).toBe("https://example.com/test.png");
  expect(requestExport).toHaveBeenCalledWith({ acceptedFileTypes: [{ type: "png", zipped: "never" }] });
  f.elements.forEach(element => expect(element.text.replaceText).not.toHaveBeenCalled());
  expect(f.sync).not.toHaveBeenCalled();
  expect(f.set).not.toHaveBeenCalled();
});
it("handles export cancellation without producing a link", async () => {
  prepare();
  jest.mocked(requestExport).mockResolvedValue({ status: "aborted" });
  expect(await exportPost(data)).toBeUndefined();
});
it.each([[true, true, 1], [false, false, 1], [false, true, 2]] as const)(
  "blocks unfinished, photo-free, or multipage designs (%s, %s, %s)", async (placeholder, photo, count) => {
    prepare(placeholder, photo, count);
    await expect(exportPost(data)).rejects.toThrow();
    expect(requestExport).not.toHaveBeenCalled();
  });
it("rejects multiple outputs and non-HTTPS links", async () => {
  prepare();
  for (const exportBlobs of [[], [{ url: "https://example.com/a.png" }, { url: "https://example.com/b.png" }], [{ url: "http://example.com/a.png" }]]) {
    jest.mocked(requestExport).mockResolvedValue({ status: "completed", exportBlobs });
    await expect(exportPost(data)).rejects.toThrow();
  }
});
it("propagates an export failure without mutating or retrying", async () => {
  const f = prepare();
  jest.mocked(requestExport).mockRejectedValue(new Error("unavailable"));
  await expect(exportPost(data)).rejects.toThrow();
  expect(requestExport).toHaveBeenCalledTimes(1);
  expect(f.sync).not.toHaveBeenCalled();
});
