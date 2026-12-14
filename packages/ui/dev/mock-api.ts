import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { createArtifactFixtures, createTaskFixtures } from "./fixtures.ts";

export function mockApi(): Plugin {
  const artifacts = createArtifactFixtures();
  const tasks = createTaskFixtures(artifacts);
  let authenticated = true;
  return {
    name: "modelshelf-local-mock",
    apply: "serve",
    transformIndexHtml: (html) =>
      html.replace(
        "<title>ModelShelf</title>",
        "<title>ModelShelf · Local mock</title>",
      ),
    configureServer(server) {
      // Registered before Vite's proxy: every API request is handled locally.
      server.middlewares.use((request, response, next) => {
        if (!request.url?.startsWith("/api/")) return next();
        void handle(request, response).catch(() =>
          send(response, { detail: "Invalid local mock request" }, 400),
        );
      });
    },
  };

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url!, "http://localhost");
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const method = request.method ?? "GET";
    if (path === "/auth/session") return send(response, { authenticated });
    if (path === "/auth/login" || path === "/auth/logout") {
      authenticated = path === "/auth/login";
      return send(response, {});
    }
    if (path === "/info")
      return send(response, {
        name: "ModelShelf · Local mock",
        version: "local-mock",
        publicArtifacts: true,
        downloads: { maxConcurrent: 2, maxConcurrentPerSource: 1 },
        network: { mirrors: {}, proxyConfigured: false },
      });
    if (path === "/artifacts/page") {
      const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const provider = url.searchParams.get("provider");
      const sortBy = url.searchParams.get("sortBy") ?? "created";
      const direction = url.searchParams.get("sortOrder") === "asc" ? 1 : -1;
      const matches = artifacts
        .map((item) => item.summary)
        .filter(
          (item) =>
            (!provider || item.provider === provider) &&
            [
              item.name,
              item.alias,
              item.sourceId,
              item.version,
              item.resolvedRevision,
            ].some((value) => value?.toLowerCase().includes(query)),
        )
        .sort(
          (left, right) =>
            direction *
            (sortBy === "size"
              ? left.totalSize - right.totalSize
              : sortBy === "name"
                ? (left.alias ?? left.name).localeCompare(
                    right.alias ?? right.name,
                  )
                : left.createdAt.localeCompare(right.createdAt)),
        );
      return send(response, paginate(matches, url));
    }
    const artifactMatch = path.match(
      /^\/artifacts\/([^/]+)(?:\/(alias|storage-stats))?$/,
    );
    if (artifactMatch) {
      const index = artifacts.findIndex(
        (item) =>
          item.summary.artifactId === decodeURIComponent(artifactMatch[1]!),
      );
      if (index < 0)
        return send(response, { detail: "Mock artifact not found" }, 404);
      const item = artifacts[index]!;
      if (method === "GET" && !artifactMatch[2]) return send(response, item);
      if (method === "PUT" && artifactMatch[2] === "alias") {
        let body = "";
        for await (const chunk of request) body += String(chunk);
        const { alias } = JSON.parse(body) as { alias: unknown };
        if (alias !== null && typeof alias !== "string")
          return send(response, { detail: "Alias must be text or null" }, 400);
        item.summary.alias = alias ?? undefined;
        return send(response, item.summary);
      }
      if (method === "DELETE" && !artifactMatch[2]) {
        artifacts.splice(index, 1);
        response.writeHead(204).end();
        return;
      }
      if (method === "POST" && artifactMatch[2] === "storage-stats") {
        const size = item.summary.totalSize;
        return send(response, {
          artifactId: item.summary.artifactId,
          logicalSize: size,
          allocatedSize: size,
          sharedLogicalSize: 0,
          sharedAllocatedSize: 0,
          sharedFileCount: 0,
          exclusiveLogicalSize: size,
          exclusiveAllocatedSize: size,
          exclusiveFileCount: item.summary.fileCount,
          metadataAllocatedSize: 4096,
          estimatedReclaimableSize: size,
          scannedAt: new Date().toISOString(),
        });
      }
    }
    const lookup = path.match(
      /^\/providers\/([^/]+)\/(models|revisions|estimate)$/,
    );
    if (lookup && method === "GET") {
      const [, provider, kind] = lookup;
      const available = artifacts.filter(
        ({ summary }) => summary.provider === provider,
      );
      if (kind === "models") {
        const query = (url.searchParams.get("q") ?? "").toLowerCase();
        const models = available
          .filter(({ summary }) =>
            summary.sourceId.toLowerCase().includes(query),
          )
          .map(({ summary }) => ({ id: summary.sourceId, name: summary.name }));
        return send(response, {
          provider,
          query,
          supportsSearch: true,
          models,
        });
      }
      const item = available.find(
        ({ summary }) => summary.sourceId === url.searchParams.get("id"),
      );
      if (!item)
        return send(
          response,
          { detail: "Choose a model from the local suggestions." },
          404,
        );
      const {
        sourceId,
        requestedRevision,
        resolvedRevision,
        totalSize,
        fileCount,
        artifactId,
      } = item.summary;
      if (kind === "revisions")
        return send(response, {
          provider,
          sourceId,
          defaultRevision: requestedRevision,
          supportsDiscovery: true,
          revisions: [
            { name: requestedRevision, kind: "revision", resolvedRevision },
          ],
        });
      if (url.searchParams.get("revision") !== requestedRevision)
        return send(
          response,
          { detail: "This revision is unavailable in local preview." },
          404,
        );
      return send(response, {
        provider,
        sourceId,
        requestedRevision,
        resolvedRevision,
        downloadable: true,
        totalSize,
        fileCount,
        metadata: [],
        storageSufficient: true,
        duplicate: { kind: "artifact", artifactId },
      });
    }
    if (path === "/tasks/page" && method === "GET") {
      const query = (url.searchParams.get("q") ?? "").toLowerCase();
      const provider = url.searchParams.get("provider");
      const status = url.searchParams.get("statusFilter") ?? "active-paused";
      const active = new Set([
        "queued",
        "downloading",
        "resolving",
        "verifying",
        "publishing",
        "scheduled",
        "awaiting_confirmation",
      ]);
      return send(
        response,
        paginate(
          tasks.filter(
            (task) =>
              (!provider || task.provider === provider) &&
              task.sourceId.toLowerCase().includes(query) &&
              (status === "all" ||
                status === task.status ||
                (status === "active" && active.has(task.status)) ||
                (status === "active-paused" &&
                  (active.has(task.status) || task.status === "paused"))),
          ),
          url,
        ),
      );
    }
    const task = tasks.find((item) => path === `/tasks/${item.id}`);
    if (task && method === "GET") return send(response, task);
    // Unknown requests never reach a real backend, including download actions.
    return send(
      response,
      {
        detail:
          "This local mock supports browsing artifacts and tasks. This action is unavailable in preview.",
      },
      501,
    );
  }
}

function paginate<T>(items: T[], url: URL) {
  const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
  const limit = Math.max(1, Number(url.searchParams.get("limit")) || 48);
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    hasMore: offset + limit < items.length,
  };
}

function send(response: ServerResponse, value: unknown, status = 200) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "X-ModelShelf-Mock": "true",
  });
  response.end(JSON.stringify(value));
}
