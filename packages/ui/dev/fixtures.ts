import type {
  ArtifactDetail,
  ArtifactSummary,
  DownloadTask,
  Provider,
} from "../src/types.ts";

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

// Synthetic metadata only: no model files are downloaded or created.
const models: Array<{
  name: string;
  sourceId: string;
  provider: Provider;
  size: number;
  files: number;
  alias?: string;
  revision?: string;
  selectedPaths?: string[];
}> = [
  {
    name: "Qwen3-32B",
    sourceId: "Qwen/Qwen3-32B",
    provider: "huggingface",
    size: 61.2 * GiB,
    files: 18,
    alias: "qwen3-production",
  },
  {
    name: "DeepSeek-R1-Distill-Qwen-7B-GGUF",
    sourceId: "unsloth/DeepSeek-R1-Distill-Qwen-7B-GGUF",
    provider: "huggingface",
    size: 4.68 * GiB,
    files: 1,
    selectedPaths: ["DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf"],
  },
  {
    name: "Qwen-Image-Edit-2509",
    sourceId: "Qwen/Qwen-Image-Edit-2509",
    provider: "modelscope-cn",
    size: 57.7 * GiB,
    files: 27,
    alias: "image-edit",
    selectedPaths: [
      "transformer/diffusion_pytorch_model-00001-of-00005.safetensors",
      "text_encoder/config.json",
      "vae/config.json",
      "model_index.json",
    ],
  },
  {
    name: "bge-m3",
    sourceId: "BAAI/bge-m3",
    provider: "modelscope-ai",
    size: 2.27 * GiB,
    files: 11,
  },
  {
    name: "Llama-3.3-70B-Instruct",
    sourceId: "meta-llama/Llama-3.3-70B-Instruct",
    provider: "huggingface",
    size: 131.4 * GiB,
    files: 36,
    alias: "llama-70b-research-long-context-evaluation",
    revision: "release/2026-10-long-context",
  },
  {
    name: "llama.cpp · b7000",
    sourceId: "ggml-org/llama.cpp",
    provider: "github-release",
    size: 183 * MiB,
    files: 6,
    revision: "b7000",
  },
  {
    name: "gemma-3-4b-it",
    sourceId: "google/gemma-3/transformers/gemma-3-4b-it",
    provider: "kaggle",
    size: 8.02 * GiB,
    files: 9,
    revision: "version:3",
  },
  {
    name: "production-embedding-model-2026-10-31-fp16",
    sourceId:
      "internal/embeddings/multilingual/production-embedding-model-2026-10-31-fp16",
    provider: "filesystem",
    size: 568 * MiB,
    files: 5,
    revision: "2026-10-31",
  },
  {
    name: "Tiny model configuration",
    sourceId: "https://example.com/models/tiny/config.json",
    provider: "http",
    size: 2048,
    files: 1,
    revision: "content",
  },
  {
    name: "Qwen3-Coder-480B-A35B-Instruct",
    sourceId: "Qwen/Qwen3-Coder-480B-A35B-Instruct",
    provider: "modelscope-cn",
    size: 894.5 * GiB,
    files: 106,
  },
];

export function createArtifactFixtures(): ArtifactDetail[] {
  return models.map((model, index) => {
    const artifactId = `demo-artifact-${index + 1}`;
    const revision = model.revision ?? "main";
    const resolvedRevision =
      (index + 1).toString(16).padStart(8, "0") +
      "a9f43c8d17e62509bc3a7d8e120f45ab";
    const summary: ArtifactSummary = {
      artifactId,
      name: model.name,
      alias: model.alias,
      provider: model.provider,
      sourceId: model.sourceId,
      version: revision,
      requestedRevision: revision,
      resolvedRevision,
      totalSize: Math.round(model.size),
      fileCount: model.files,
      createdAt: new Date(
        Date.UTC(2026, 10, 4 - index, 8, index * 5),
      ).toISOString(),
      relativePath: `${model.provider}/${model.sourceId}/${resolvedRevision}`,
      selectedPaths: model.selectedPaths,
    };
    const paths = model.selectedPaths ?? [];
    const fileSize = Math.floor(summary.totalSize / model.files);
    return {
      summary,
      manifest: {
        schemaVersion: 1,
        artifactId,
        name: model.name,
        version: revision,
        source: {
          provider: model.provider,
          id: model.sourceId,
          requestedRevision: revision,
          resolvedRevision,
          selectedPaths: model.selectedPaths,
        },
        contentSha256: "d".repeat(64),
        createdAt: summary.createdAt,
        totalSize: summary.totalSize,
        fileCount: model.files,
        files: Array.from({ length: model.files }, (_, file) => ({
          path:
            paths[file] ??
            (file === 0
              ? "config.json"
              : `weights/model-${String(file).padStart(5, "0")}.safetensors`),
          size: fileSize + (file === 0 ? summary.totalSize % model.files : 0),
          sha256: (file + 1).toString(16).padStart(64, "0"),
        })),
      },
    };
  });
}

export function createTaskFixtures(
  artifacts: ArtifactDetail[],
): DownloadTask[] {
  return ["downloading", "paused", "queued", "failed", "completed"].map(
    (status, index) => {
      const item = artifacts[index]!.summary;
      return {
        id: `demo-task-${index + 1}`,
        provider: item.provider,
        sourceId: item.sourceId,
        requestedRevision: item.requestedRevision,
        resolvedRevision: item.resolvedRevision,
        status: status as DownloadTask["status"],
        queuePosition: index,
        progress: status === "completed" ? 1 : index === 2 ? 0 : 0.42,
        bytesDownloaded: Math.round(
          item.totalSize *
            (status === "completed" ? 1 : index === 2 ? 0 : 0.42),
        ),
        totalBytes: item.totalSize,
        instantaneousBytesPerSecond:
          status === "downloading" ? 32 * MiB : undefined,
        averageBytesPerSecond: 28 * MiB,
        etaSeconds: status === "downloading" ? 720 : undefined,
        createdAt: item.createdAt,
        updatedAt: item.createdAt,
        artifactId: status === "completed" ? item.artifactId : undefined,
        error:
          status === "failed"
            ? "Demo: connection interrupted. Retry the download to continue."
            : undefined,
      };
    },
  );
}
