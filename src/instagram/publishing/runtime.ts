import { fileURLToPath } from "node:url";
import {
  createPublishingService,
  type PublishingDependencies,
} from "./service.js";
import { createCloudinaryHost } from "./cloudinary.js";
import { createInstagramPublishingApi } from "./meta.js";
import { instagramJpeg } from "./jpeg.js";
export function configuredPublishing(
  reviews: PublishingDependencies["reviews"],
  confirmGameday: PublishingDependencies["confirmGameday"],
  config: {
    instagramToken: string | undefined;
    cloudName: string | undefined;
    apiKey: string | undefined;
    apiSecret: string | undefined;
  },
) {
  let host: ReturnType<typeof createCloudinaryHost> | undefined;
  if (config.cloudName && config.apiKey && config.apiSecret) {
    try {
      host = createCloudinaryHost({
        cloudName: config.cloudName,
        apiKey: config.apiKey,
        apiSecret: config.apiSecret,
      });
    } catch {}
  }
  return createPublishingService(
    fileURLToPath(
      new URL("../../../data/instagram-publishing.json", import.meta.url),
    ),
    {
      reviews,
      confirmGameday,
      host,
      api: config.instagramToken?.trim()
        ? createInstagramPublishingApi(config.instagramToken)
        : undefined,
      jpeg: instagramJpeg,
    },
  );
}
