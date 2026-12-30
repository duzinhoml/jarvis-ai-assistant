/** Isolated publishing simulation: no Instagram/Cloudinary credentials or outgoing requests. */
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  createPublishingService,
  type PublishingDependencies,
} from "../instagram/publishing/service.js";
export function publishingPreview(
  reviews: PublishingDependencies["reviews"],
  confirmGameday: PublishingDependencies["confirmGameday"],
) {
  const dir = mkdtempSync(join(tmpdir(), "jarvis-publishing-preview-")),
    path = join(dir, "publishing.json");
  let published = 0,
    uncertain = false;
  const make = () =>
    createPublishingService(path, {
      reviews,
      confirmGameday,
      jpeg: async () => new Uint8Array([255, 216, 255, 217]),
      host: {
        upload: async () =>
          "https://res.cloudinary.com/synthetic/image/upload/test.jpg",
        remove: async () => {},
      },
      api: {
        account: async () => "111",
        create: async () => "222",
        status: async () => (published ? "PUBLISHED" : "FINISHED"),
        publish: async () => {
          published++;
          if (uncertain) throw new Error("Synthetic acknowledgement lost");
          return "333";
        },
        permalink: async () => "https://www.instagram.com/p/SyntheticOnly/",
      },
      pollDelayMs: 1,
    });
  let current = make();
  const service: ReturnType<typeof createPublishingService> = {
    start: (...args) => current.start(...args),
    get: async (...args) => ({
      ...(await current.get(...args)),
      simulated: true,
    }),
    edit: (...args) => current.edit(...args),
    reconcile: (...args) => current.reconcile(...args),
    stop: () => current.stop(),
    whenIdle: () => current.whenIdle(),
  };
  return {
    service,
    uncertain: () => {
      uncertain = true;
    },
    count: () => published,
    reset: async () => {
      current.stop();
      await current.whenIdle();
      await rm(path, { force: true });
      published = 0;
      uncertain = false;
      current = make();
    },
    close: async () => {
      current.stop();
      await current.whenIdle();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
