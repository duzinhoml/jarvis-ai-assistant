import { build } from "esbuild";
await build({
  entryPoints: ["src/web/ui/main.tsx"],
  bundle: true,
  outdir: "dist/browser",
  entryNames: "app",
  platform: "browser",
  format: "esm",
  target: ["safari16.4", "chrome110"],
  minify: true,
  sourcemap: true,
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "info",
});
