import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdtemp, mkdir, readFile, writeFile, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import webpack from "webpack";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const tooling = createRequire(require.resolve("@canva/app-scripts"));
const TerserPlugin = tooling("terser-webpack-plugin");
const stage = await mkdtemp(join(tmpdir(), "jarvis-canva-bundle-"));
const output = join(root, "dist", "app.js");
const temporary = `${output}.${randomUUID()}.tmp`;
let compiler;

try {
  compiler = webpack({
    mode: "production",
    context: root,
    entry: { app: join(root, "src/index.tsx") },
    target: "web",
    devtool: false,
    performance: { maxAssetSize: 5_000_000, maxEntrypointSize: 5_000_000, hints: "error" },
    resolve: {
      alias: { styles: join(root, "styles") },
      extensions: [".ts", ".tsx", ".js", ".css"],
    },
    module: { rules: [
      { test: /\.tsx?$/, exclude: /node_modules/, use: [{
        loader: tooling.resolve("ts-loader"),
        options: { transpileOnly: true, compilerOptions: { sourceMap: false, inlineSources: false, noEmit: false } },
      }] },
      { test: /\.css$/, exclude: /node_modules/, use: [
        tooling.resolve("style-loader"),
        { loader: tooling.resolve("css-loader"), options: { modules: true } },
      ] },
      { test: /\.css$/, include: /node_modules/, use: [tooling.resolve("style-loader"), tooling.resolve("css-loader")] },
      { test: /\.(woff2?|png|jpe?g|svg)$/i, type: "asset/inline" },
    ] },
    optimization: {
      splitChunks: false, runtimeChunk: false,
      minimizer: [new TerserPlugin({ extractComments: false, terserOptions: { format: { ascii_only: true } } })],
    },
    output: { filename: "app.js", path: stage },
    plugins: [
      new webpack.DefinePlugin({ "module.hot": "false" }),
      new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 }),
    ],
  });
  const stats = await new Promise((resolve, reject) => compiler.run((error, result) => {
    if (error) reject(error);
    else if (!result || result.hasErrors() || result.hasWarnings()) reject(new Error(result?.toString({ all: false, errors: true, warnings: true }) || "Build failed."));
    else resolve(result);
  }));
  const assets = stats.toJson({ all: false, assets: true }).assets ?? [];
  if (assets.length !== 1 || assets[0].name !== "app.js") throw new Error("Expected one self-contained app.js asset.");
  const bundle = await readFile(join(stage, "app.js"));
  if (!bundle.length || bundle.length >= 5_000_000) throw new Error("Bundle must be nonempty and below Canva's 5 MB limit.");
  await mkdir(dirname(output), { recursive: true });
  await writeFile(temporary, bundle, { flag: "wx" });
  await rename(temporary, output);
  console.log(`[canva-build] Created dist/app.js (${bundle.length.toLocaleString("en-US")} bytes). Styles are embedded; no environment files were loaded.`);
} catch (error) {
  console.error("[canva-build]", error instanceof Error ? error.message : "Bundle preparation failed.");
  process.exitCode = 1;
} finally {
  if (compiler) await new Promise(resolve => compiler.close(() => resolve()));
  await rm(temporary, { force: true });
  await rm(stage, { recursive: true, force: true });
}
