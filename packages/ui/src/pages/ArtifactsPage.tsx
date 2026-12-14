import {
  Copy,
  ExternalLink,
  Gem,
  HardDrive,
  MoreHorizontal,
  Terminal,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  SourceLogo,
  providerLabel,
  sourceOptions,
} from "../components/SourceLogo.tsx";
import { Button } from "@/components/motion/button/base";
import { StatefulButton } from "@/components/motion/button/stateful";
import {
  CenterMorphModal,
  CenterMorphModalContent,
} from "@/components/motion/center-morph-modal";
import { Input } from "@/components/motion/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/motion/popover";
import { AnimatedBadge } from "@/components/motion/animated-badge";
import {
  CopyButton,
  EmptyState,
  ErrorBox,
  FilterBar,
  Loading,
  MetaTile,
  PageHeader,
  PageShell,
  SectionTitle,
  SelectField,
  Stat,
  useToast,
} from "@/components/ui";
import { api, formatBytes } from "../api.ts";
import { destructiveButton } from "../components/DeleteConfirm.tsx";
import { FileTree } from "../components/FileTree.tsx";
import { selectionSummary } from "../selection.ts";
import { sourceModelUrl, sourceVendor } from "../source.ts";
import type {
  ArtifactDetail,
  ArtifactStorageStats,
  ArtifactSummary,
  Page,
  Provider,
} from "../types.ts";

const pageSize = 48;

type SortOption =
  | "created:desc"
  | "created:asc"
  | "name:asc"
  | "name:desc"
  | "size:desc"
  | "size:asc";

const sortOptions: Array<{ value: SortOption; label: string }> = [
  { value: "created:desc", label: "Newest first" },
  { value: "created:asc", label: "Oldest first" },
  { value: "name:asc", label: "Name · A–Z" },
  { value: "name:desc", label: "Name · Z–A" },
  { value: "size:desc", label: "Size · largest first" },
  { value: "size:asc", label: "Size · smallest first" },
];

function ImmutableBadge() {
  return (
    <AnimatedBadge
      status="neutral"
      size="sm"
      icon={<Gem className="size-3.5" />}
    >
      Immutable
    </AnimatedBadge>
  );
}

function artifactsPath(
  query: string,
  provider: Provider | "",
  sort: SortOption,
  offset: number,
) {
  const [sortBy, sortOrder] = sort.split(":") as [
    "created" | "name" | "size",
    "asc" | "desc",
  ];
  const parameters = new URLSearchParams({
    limit: String(pageSize),
    offset: String(offset),
    sortBy,
    sortOrder,
  });
  if (query) parameters.set("q", query);
  if (provider) parameters.set("provider", provider);
  return `/artifacts/page?${parameters.toString()}`;
}

function artifactAlias(item: ArtifactSummary): string {
  return (
    item.alias ??
    (item.name
      .normalize("NFKD")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") ||
      "model")
  );
}

function shellArgument(value: string): string {
  return /^[a-zA-Z0-9_@%+=:,./-]+$/.test(value)
    ? value
    : `'${value.replaceAll("'", `'"'"'`)}'`;
}

function addCommand(item: ArtifactSummary): string {
  const command = [
    "modelshelf add",
    shellArgument(item.provider),
    shellArgument(item.sourceId),
    "--revision",
    shellArgument(item.resolvedRevision),
    "--artifact",
    shellArgument(item.alias ?? item.artifactId),
  ];
  command.push("--alias", shellArgument(artifactAlias(item)));
  return command.join(" ");
}

function modelConfig(item: ArtifactSummary): string {
  const quote = (value: string) => JSON.stringify(value);
  const lines = [
    `alias: ${quote(artifactAlias(item))}`,
    `provider: ${quote(item.provider)}`,
    `id: ${quote(item.sourceId)}`,
    `revision: ${quote(item.resolvedRevision)}`,
    `artifact: ${quote(item.alias ?? item.artifactId)}`,
  ];
  return [...lines, ""].join("\n");
}

export function ArtifactsPage({ canManage = false }: { canManage?: boolean }) {
  const navigate = useNavigate();
  const { artifactId } = useParams<{ artifactId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get("q") ?? "";
  const provider =
    sourceOptions.find(
      (option) => option.value === searchParams.get("provider"),
    )?.value ?? "";
  const sort =
    sortOptions.find((option) => option.value === searchParams.get("sort"))
      ?.value ?? "created:desc";
  const listPath = `/artifacts${searchParams.size ? `?${searchParams}` : ""}`;
  function updateFilters(values: {
    q?: string;
    provider?: Provider | "";
    sort?: SortOption;
  }) {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(values)) {
          if (!value || (key === "sort" && value === "created:desc"))
            next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );
  }
  function detailPath(id: string) {
    return `/artifacts/${encodeURIComponent(id)}${searchParams.size ? `?${searchParams}` : ""}`;
  }
  const [items, setItems] = useState<ArtifactSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const { notify } = useToast();
  const [shownArtifactId, setShownArtifactId] = useState(artifactId);
  const [deletingArtifactId, setDeletingArtifactId] = useState<string>();
  const [artifactDetail, setArtifactDetail] = useState<ArtifactDetail>();
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const aliasField = useRef<HTMLInputElement>(null);
  const editAlias = useRef(false);
  const [aliasInput, setAliasInput] = useState("");
  const [aliasError, setAliasError] = useState("");
  const [savingAlias, setSavingAlias] = useState(false);
  const [storageStats, setStorageStats] = useState<ArtifactStorageStats>();
  const [storageStatsLoading, setStorageStatsLoading] = useState(false);
  const [storageStatsError, setStorageStatsError] = useState("");
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      void api<Page<ArtifactSummary>>(artifactsPath(query, provider, sort, 0))
        .then((result) => {
          if (!active) return;
          setItems(result.items);
          setTotal(result.total);
          setHasMore(result.hasMore);
        })
        .catch((cause) => {
          if (active)
            setError(cause instanceof Error ? cause.message : String(cause));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, provider, sort]);

  useEffect(() => {
    if (artifactId) setShownArtifactId(artifactId);
  }, [artifactId]);

  useEffect(() => {
    if (!artifactId) return;
    let active = true;
    setArtifactDetail(undefined);
    setAliasError("");
    setDetailLoading(true);
    setDetailError("");
    setStorageStats(undefined);
    setStorageStatsError("");
    void api<ArtifactDetail>(`/artifacts/${encodeURIComponent(artifactId)}`)
      .then((result) => {
        if (!active) return;
        setArtifactDetail(result);
        setAliasInput(result.summary.alias ?? "");
      })
      .catch((cause) => {
        if (active)
          setDetailError(
            cause instanceof Error ? cause.message : String(cause),
          );
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => {
      active = false;
    };
  }, [artifactId]);

  async function loadMore() {
    setLoading(true);
    setError("");
    try {
      const result = await api<Page<ArtifactSummary>>(
        artifactsPath(query, provider, sort, items.length),
      );
      setItems((current) => [...current, ...result.items]);
      setHasMore(result.hasMore);
      setTotal(result.total);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }

  function copyFailed(message: string) {
    notify({
      status: "error",
      title: "Could not copy to clipboard",
      description: message,
    });
  }

  async function deleteArtifact(item: ArtifactSummary): Promise<boolean> {
    setDeletingArtifactId(item.artifactId);
    setError("");
    try {
      await api<void>(`/artifacts/${encodeURIComponent(item.artifactId)}`, {
        method: "DELETE",
      });
      setItems((current) =>
        current.filter((candidate) => candidate.artifactId !== item.artifactId),
      );
      setTotal((current) => Math.max(0, current - 1));
      if (artifactId === item.artifactId) navigate(listPath);
      notify({
        status: "success",
        title: "Artifact deleted",
        description: item.alias ?? item.name,
      });
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      return false;
    } finally {
      setDeletingArtifactId(undefined);
    }
  }

  async function saveAlias() {
    if (!artifactDetail) return;
    setSavingAlias(true);
    setAliasError("");
    try {
      const alias = aliasInput.trim() || null;
      const summary = await api<ArtifactSummary>(
        `/artifacts/${encodeURIComponent(artifactDetail.summary.artifactId)}/alias`,
        {
          method: "PUT",
          body: JSON.stringify({ alias }),
        },
      );
      setArtifactDetail((current) =>
        current ? { ...current, summary } : current,
      );
      setItems((current) =>
        current.map((item) =>
          item.artifactId === summary.artifactId ? summary : item,
        ),
      );
      setAliasInput(summary.alias ?? "");
      notify({
        status: "success",
        title: alias ? "Alias saved" : "Alias removed",
        description: alias ?? summary.name,
      });
    } catch (cause) {
      setAliasError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSavingAlias(false);
    }
  }

  async function calculateStorageStats() {
    if (!artifactDetail) return;
    setStorageStatsLoading(true);
    setStorageStatsError("");
    try {
      const result = await api<ArtifactStorageStats>(
        `/artifacts/${encodeURIComponent(artifactDetail.summary.artifactId)}/storage-stats`,
        {
          method: "POST",
        },
      );
      setStorageStats(result);
    } catch (cause) {
      setStorageStatsError(
        cause instanceof Error ? cause.message : String(cause),
      );
    } finally {
      setStorageStatsLoading(false);
    }
  }

  const detail =
    artifactDetail?.summary.artifactId === shownArtifactId
      ? artifactDetail
      : undefined;
  useEffect(() => {
    if (!artifactId) editAlias.current = false;
    if (!detail || !editAlias.current || !aliasField.current) return;
    aliasField.current.focus();
    aliasField.current.select();
    editAlias.current = false;
  }, [detail, artifactId]);

  const closeDetail = useCallback(
    () => navigate(listPath),
    [navigate, listPath],
  );
  const changeDetailOpen = useCallback(
    (open: boolean) => {
      if (!open) closeDetail();
    },
    [closeDetail],
  );
  return (
    <PageShell>
      <PageHeader
        title="Artifacts"
        count={loading || error ? undefined : total}
        actions={
          (query || provider || sort !== "created:desc") && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                updateFilters({ q: "", provider: "", sort: "created:desc" })
              }
            >
              Reset filters
            </Button>
          )
        }
      />
      <FilterBar
        label="Search artifacts"
        placeholder="Search artifacts…"
        query={query}
        onChange={(q) => updateFilters({ q })}
      >
        <SelectField
          compact
          label="Source"
          value={provider}
          options={sourceOptions}
          onChange={(provider) => updateFilters({ provider })}
        />
        <SelectField
          compact
          contentClassName="left-auto"
          label="Sort"
          value={sort}
          options={sortOptions}
          onChange={(sort) => updateFilters({ sort })}
        />
      </FilterBar>
      {error && <ErrorBox className="mb-4">{error}</ErrorBox>}
      <div className="grid gap-4 sm:auto-rows-fr sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => (
          <ArtifactCard
            key={item.artifactId}
            item={item}
            path={detailPath(item.artifactId)}
            canManage={canManage}
            deleting={deletingArtifactId === item.artifactId}
            onOpen={() => {
              editAlias.current = true;
              navigate(detailPath(item.artifactId));
            }}
            onDelete={() => deleteArtifact(item)}
            onCopyError={copyFailed}
          />
        ))}
      </div>
      {loading && items.length === 0 && (
        <Loading className="py-16">Loading artifacts…</Loading>
      )}
      {hasMore && (
        <div className="flex justify-center pt-6">
          <StatefulButton
            variant="outline"
            state={loading ? "loading" : "idle"}
            loadingText="Loading…"
            onClick={() => void loadMore()}
          >
            Load more
          </StatefulButton>
        </div>
      )}
      {!loading && items.length === 0 && (
        <EmptyState title="No matching artifacts">
          {query || provider
            ? "Try a different keyword or source, or reset your filters."
            : "Completed and verified downloads will appear here."}
          {canManage && !query && !provider && (
            <div className="mt-4">
              <Button variant="outline" onClick={() => navigate("/tasks/new")}>
                New download
              </Button>
            </div>
          )}
        </EmptyState>
      )}
      <CenterMorphModal
        open={artifactId !== undefined}
        onOpenChange={changeDetailOpen}
      >
        <CenterMorphModalContent
          ariaLabel="Artifact details"
          showCloseButton={false}
          className="max-w-[980px]"
        >
          <div className="flex max-h-[calc(100dvh-6rem)] flex-col">
            <header className="flex items-start justify-between gap-3 border-b border-border px-4.5 pb-4.5 pt-5 sm:gap-6 sm:px-6">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold leading-tight tracking-tight [overflow-wrap:anywhere] sm:text-xl">
                  {detail?.summary.alias ?? detail?.summary.name ?? "Artifact"}
                </h2>
                {detail?.summary.alias && (
                  <p className="mt-1 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
                    {detail.summary.name}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2.5">
                <span className="hidden sm:block">
                  <ImmutableBadge />
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Close artifact details"
                  onClick={closeDetail}
                >
                  <X className="size-4" aria-hidden />
                </Button>
              </div>
            </header>
            <div className="grid min-h-0 gap-4 overflow-y-auto px-4.5 pb-5 pt-4 sm:px-6 sm:pb-6 sm:pt-5.5">
              {detailLoading && (
                <Loading className="min-h-[180px]">
                  Loading artifact details…
                </Loading>
              )}
              {detailError && <ErrorBox>{detailError}</ErrorBox>}
              {detail && (
                <>
                  <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                    <MetaTile label="Source">
                      {sourceModelUrl(
                        detail.summary.provider,
                        detail.summary.sourceId,
                        detail.summary.resolvedRevision,
                      ) ? (
                        <a
                          className="inline-flex max-w-full items-center gap-1 text-primary hover:underline"
                          href={sourceModelUrl(
                            detail.summary.provider,
                            detail.summary.sourceId,
                            detail.summary.resolvedRevision,
                          )!}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {providerLabel(detail.summary.provider)} ·{" "}
                          {detail.summary.sourceId}
                          <ExternalLink
                            className="size-3 shrink-0"
                            aria-hidden
                          />
                        </a>
                      ) : (
                        `${providerLabel(detail.summary.provider)} · ${detail.summary.sourceId}`
                      )}
                    </MetaTile>
                    <MetaTile label="Selection">
                      {selectionSummary(detail.summary.selectedPaths)}
                    </MetaTile>
                    <MetaTile label="Requested revision" mono>
                      {detail.summary.requestedRevision}
                    </MetaTile>
                    <MetaTile label="Resolved revision" mono>
                      {detail.summary.resolvedRevision}
                    </MetaTile>
                    <MetaTile label="Content">
                      {detail.summary.fileCount.toLocaleString()}{" "}
                      {detail.summary.fileCount === 1 ? "file" : "files"} ·{" "}
                      {formatBytes(detail.summary.totalSize)}
                    </MetaTile>
                    <MetaTile label="Added to shelf">
                      {new Date(detail.summary.createdAt).toLocaleString()}
                    </MetaTile>
                  </div>
                  <details className="border-y border-border py-1">
                    <summary className="cursor-pointer py-2 text-sm font-medium text-muted-foreground hover:text-foreground">
                      Checksums and storage path
                    </summary>
                    <div className="grid min-w-0 gap-3 pb-3 pt-2">
                      <MetaTile label="Content SHA-256" mono>
                        {detail.manifest.contentSha256}
                      </MetaTile>
                      {detail.summary.selectionDigest && (
                        <MetaTile label="Selection digest" mono>
                          {detail.summary.selectionDigest}
                        </MetaTile>
                      )}
                      <MetaTile label="Storage path" mono>
                        {detail.summary.relativePath}
                      </MetaTile>
                    </div>
                  </details>
                  <FileTree files={detail.manifest.files} />
                  {canManage && (
                    <section className="grid items-end gap-3 border-t border-border pt-4 md:grid-cols-[minmax(0,1fr)_minmax(280px,1fr)]">
                      <SectionTitle
                        icon={<Tag />}
                        title="Alias"
                        description="Changing the alias keeps the original ID and storage path."
                      />
                      <div className="grid min-w-0 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                        <Input
                          ref={aliasField}
                          aria-label="Artifact alias"
                          value={aliasInput}
                          maxLength={128}
                          placeholder="Optional artifact alias"
                          onChange={(value) => {
                            setAliasInput(value);
                            setAliasError("");
                          }}
                        />
                        <StatefulButton
                          state={savingAlias ? "loading" : "idle"}
                          loadingText="Saving…"
                          disabled={
                            aliasInput.trim() === (detail.summary.alias ?? "")
                          }
                          onClick={() => void saveAlias()}
                        >
                          {detail.summary.alias && !aliasInput.trim()
                            ? "Remove alias"
                            : "Save alias"}
                        </StatefulButton>
                      </div>
                      {aliasError && (
                        <ErrorBox className="md:col-span-2">
                          {aliasError}
                        </ErrorBox>
                      )}
                    </section>
                  )}
                  {canManage && (
                    <section className="grid gap-3 border-t border-border pt-4">
                      <SectionTitle
                        icon={<HardDrive />}
                        title="Disk usage"
                        description="Scanning files and hardlinks may wake sleeping disks."
                        action={
                          <StatefulButton
                            variant="outline"
                            size="sm"
                            state={storageStatsLoading ? "loading" : "idle"}
                            loadingText="Calculating…"
                            onClick={() => void calculateStorageStats()}
                          >
                            {storageStats
                              ? "Recalculate"
                              : "Calculate disk usage"}
                          </StatefulButton>
                        }
                      />
                      {storageStatsError && (
                        <ErrorBox>{storageStatsError}</ErrorBox>
                      )}
                      {storageStats && (
                        <>
                          <div className="grid gap-2.5 sm:grid-cols-2">
                            <Stat
                              label="Logical content"
                              value={formatBytes(storageStats.logicalSize)}
                              detail="Manifest file sizes"
                            />
                            <Stat
                              label="Shared via hardlinks"
                              value={formatBytes(
                                storageStats.sharedLogicalSize,
                              )}
                              detail={`${storageStats.sharedFileCount.toLocaleString()} files · ${formatBytes(storageStats.sharedAllocatedSize)} allocated`}
                            />
                            <Stat
                              label="Exclusive content"
                              value={formatBytes(
                                storageStats.exclusiveLogicalSize,
                              )}
                              detail={`${storageStats.exclusiveFileCount.toLocaleString()} files · ${formatBytes(storageStats.exclusiveAllocatedSize)} allocated`}
                            />
                            <Stat
                              label="Estimated reclaimable"
                              value={formatBytes(
                                storageStats.estimatedReclaimableSize,
                              )}
                              detail={`Includes ${formatBytes(storageStats.metadataAllocatedSize)} of manifest and directory metadata`}
                            />
                          </div>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            Allocated blocks referenced by this artifact:{" "}
                            {formatBytes(storageStats.allocatedSize)}.
                            Reclaimable space is an estimate; ZFS compression,
                            RAID-Z allocation and snapshots can make the
                            dataset-level change differ. Scanned{" "}
                            {new Date(storageStats.scannedAt).toLocaleString()}.
                          </p>
                        </>
                      )}
                    </section>
                  )}
                </>
              )}
            </div>
          </div>
        </CenterMorphModalContent>
      </CenterMorphModal>
    </PageShell>
  );
}

function ArtifactCard({
  item,
  path,
  canManage,
  deleting,
  onOpen,
  onDelete,
  onCopyError,
}: {
  item: ArtifactSummary;
  path: string;
  canManage: boolean;
  deleting: boolean;
  onOpen: () => void;
  onDelete: () => Promise<boolean>;
  onCopyError: (message: string) => void;
}) {
  const [actionsOpen, setActionsOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [menuSide, setMenuSide] = useState<"top" | "bottom">("bottom");
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const cancelTrigger = useRef<HTMLButtonElement>(null);
  const actionsPanel = useRef<HTMLDivElement>(null);
  const wasConfirmingDelete = useRef(false);
  useEffect(() => {
    if (!actionsOpen) return;
    const frame = requestAnimationFrame(() =>
      actionsPanel.current
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [actionsOpen]);
  useLayoutEffect(() => {
    if (actionsOpen) {
      if (confirmingDelete) cancelTrigger.current?.focus();
      else if (wasConfirmingDelete.current) deleteTrigger.current?.focus();
    }
    wasConfirmingDelete.current = confirmingDelete;
  }, [actionsOpen, confirmingDelete]);
  function cancelDelete() {
    setConfirmingDelete(false);
  }
  const title = item.alias ?? item.name;
  const vendor = sourceVendor(item.provider, item.sourceId);
  const platform =
    item.provider === "huggingface"
      ? "Hugging Face"
      : item.provider === "github-release"
        ? "GitHub"
        : providerLabel(item.provider);
  const sourceUrl = sourceModelUrl(
    item.provider,
    item.sourceId,
    item.resolvedRevision,
  );
  const headingId = `artifact-card-${item.artifactId}`;

  return (
    <article
      aria-labelledby={headingId}
      className="relative grid min-w-0 grid-rows-[1fr_auto] gap-4 rounded-xl border border-border bg-card p-4 sm:p-5 transition-colors hover:border-border-strong has-[:focus-visible]:border-border-strong"
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <h2
          id={headingId}
          className="min-w-0 text-base font-semibold leading-6 tracking-tight [overflow-wrap:anywhere] [text-wrap:initial]"
        >
          <Link
            to={path}
            title={item.alias ? `${title} · ${item.name}` : title}
            className="block transition-colors after:absolute after:inset-0 after:rounded-xl hover:text-primary focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-ring"
          >
            <span className="line-clamp-2">{title}</span>
          </Link>
        </h2>
        <Popover
          className="-mr-2 -mt-1.5 shrink-0 [@media(pointer:coarse)]:-mt-2.5"
          side={menuSide}
          open={actionsOpen}
          onOpenChange={(open) => {
            if (deleting) return;
            if (open && menuTrigger.current) {
              const { top, bottom } =
                menuTrigger.current.getBoundingClientRect();
              setMenuSide(
                window.innerHeight - bottom < 264 && top > 264
                  ? "top"
                  : "bottom",
              );
            }
            setActionsOpen(open);
            if (!open) setConfirmingDelete(false);
          }}
          align="end"
          sideOffset={8}
        >
          <PopoverTrigger>
            <Button
              variant="ghost"
              size="icon"
              ref={menuTrigger}
              aria-label={`More actions for ${title}`}
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </Button>
          </PopoverTrigger>
          {actionsOpen && (
            <PopoverContent
              className={
                confirmingDelete
                  ? "w-72 rounded-2xl border border-border-strong p-2"
                  : "w-56 rounded-2xl border border-border-strong p-1"
              }
            >
              {confirmingDelete ? (
                <div
                  ref={actionsPanel}
                  className="grid gap-4 p-2"
                  role="group"
                  aria-label={`Delete ${item.name}?`}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      if (!deleting) cancelDelete();
                    }
                  }}
                >
                  <div className="grid gap-2">
                    <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">
                      Delete {item.name}?
                    </h3>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Its manifest and all {item.fileCount.toLocaleString()}{" "}
                      files will be permanently removed. Logical size:{" "}
                      {formatBytes(item.totalSize)}. Shared files may reduce the
                      physical space released.
                    </p>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      ref={cancelTrigger}
                      variant="outline"
                      size="sm"
                      disabled={deleting}
                      onClick={cancelDelete}
                    >
                      Cancel
                    </Button>
                    <StatefulButton
                      size="sm"
                      className={destructiveButton}
                      state={deleting ? "loading" : "idle"}
                      loadingText="Deleting…"
                      onClick={async () => {
                        if (await onDelete()) setActionsOpen(false);
                      }}
                    >
                      Delete artifact
                    </StatefulButton>
                  </div>
                </div>
              ) : (
                <div
                  ref={actionsPanel}
                  className="grid gap-1 p-1"
                  role="group"
                  aria-label={`Actions for ${title}`}
                >
                  <CopyButton
                    variant="ghost"
                    size="sm"
                    className="justify-start [&>span]:flex-row-reverse [&>span]:gap-1.5"
                    value={addCommand(item)}
                    onCopyError={onCopyError}
                    icon={<Terminal className="size-3.5" aria-hidden />}
                  >
                    Copy CLI command
                  </CopyButton>
                  <CopyButton
                    variant="ghost"
                    size="sm"
                    className="justify-start [&>span]:flex-row-reverse [&>span]:gap-1.5"
                    value={modelConfig(item)}
                    onCopyError={onCopyError}
                    icon={<Copy className="size-3.5" aria-hidden />}
                  >
                    Copy model config
                  </CopyButton>
                  {canManage && (
                    <>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="justify-start"
                        onClick={() => {
                          setActionsOpen(false);
                          onOpen();
                        }}
                      >
                        <Tag className="size-3.5" aria-hidden />
                        {item.alias ? "Change alias" : "Set alias"}
                      </Button>
                      <Button
                        ref={deleteTrigger}
                        variant="ghost"
                        size="sm"
                        className="justify-start text-destructive hover:text-destructive"
                        onClick={() => setConfirmingDelete(true)}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                        Delete artifact
                      </Button>
                    </>
                  )}
                </div>
              )}
            </PopoverContent>
          )}
        </Popover>
      </div>
      <div className="flex min-w-0 items-center justify-between gap-2 text-[13px] leading-5">
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <SourceLogo provider={item.provider} />
          {vendor && (
            <>
              <span
                className="max-w-[45%] shrink-0 truncate font-medium text-foreground"
                title={vendor}
              >
                <span className="sr-only">Vendor </span>
                {vendor}
              </span>
              <span aria-hidden>·</span>
            </>
          )}
          {sourceUrl ? (
            <a
              href={sourceUrl}
              target="_blank"
              rel="noreferrer"
              title={item.sourceId}
              aria-label={`${providerLabel(item.provider)} · ${item.sourceId} (opens in new tab)`}
              className="relative -my-1 truncate py-1 hover:text-primary hover:underline"
            >
              {platform}
            </a>
          ) : (
            <span className="truncate" title={item.sourceId}>
              {platform}
            </span>
          )}
        </span>
        <span className="shrink-0 font-medium tabular-nums text-muted-foreground">
          {formatBytes(item.totalSize)}
        </span>
      </div>
    </article>
  );
}
