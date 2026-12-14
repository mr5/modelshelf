import DOMPurify from "dompurify";
import { marked } from "marked";
import { ArrowUpRight } from "lucide-react";
import {
  memo,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { CodeBlock } from "@/components/agents/code-block";
import type { AgentCodeLanguage } from "@/components/agents/agent-code";
import { ButtonLink } from "@/components/motion/button/base";
import {
  ErrorBox,
  Loading,
  PageHeader,
  PageShell,
  Panel,
  useToast,
  writeClipboard,
} from "@/components/ui";

const languageAliases: Record<string, AgentCodeLanguage> = {
  bash: "bash",
  sh: "bash",
  shell: "bash",
  json: "json",
  diff: "diff",
  ts: "typescript",
  typescript: "typescript",
  tsx: "tsx",
  yaml: "yaml",
  yml: "yaml",
  ini: "ini",
  fstab: "ini",
};

function headingId(value: string) {
  return value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-")
    .replace(/^-|-$/g, "");
}

function renderMarkdown(markdown: string) {
  const headings: Array<{ id: string; title: string; depth: number }> = [];
  const usedIds = new Map<string, number>();
  const blocks: Array<{
    code: string;
    language: AgentCodeLanguage;
  }> = [];
  const renderer = new marked.Renderer();
  renderer.heading = function ({ tokens, depth, text }) {
    const content = this.parser.parseInline(tokens);
    const base = headingId(text);
    const count = usedIds.get(base) ?? 0;
    usedIds.set(base, count + 1);
    const id = count ? `${base}-${count}` : base;
    if (depth === 2 || depth === 3)
      headings.push({ id, depth, title: text.replace(/[*_`]/g, "") });
    return `<h${depth} id="${id}">${content}</h${depth}>`;
  };
  renderer.code = ({ text, lang }) => {
    const requested =
      lang?.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? "plaintext";
    const index =
      blocks.push({
        code: text,
        language: languageAliases[requested] ?? "text",
      }) - 1;
    return `<div data-code-block="${index}"></div>`;
  };
  const rendered = marked.parse(markdown, { renderer });
  if (typeof rendered !== "string")
    throw new Error("Markdown renderer returned no document");
  return { html: DOMPurify.sanitize(rendered), blocks, headings };
}

function focusSection(id: string) {
  requestAnimationFrame(() => {
    const target = document.getElementById(id);
    target?.setAttribute("tabindex", "-1");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView();
  });
}

export function IntegrationPage() {
  const [markdown, setMarkdown] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [activeSection, setActiveSection] = useState("");
  const rendered = useMemo(
    () => (markdown ? renderMarkdown(markdown) : null),
    [markdown],
  );
  const articleRef = useRef<HTMLElement>(null);
  const [codeTargets, setCodeTargets] = useState<Element[]>([]);
  const { notify } = useToast();

  useEffect(() => {
    setCodeTargets(
      Array.from(
        articleRef.current?.querySelectorAll("[data-code-block]") ?? [],
      ),
    );
  }, [rendered]);

  useEffect(() => {
    if (
      rendered &&
      codeTargets.length === rendered.blocks.length &&
      window.location.hash
    ) {
      try {
        document
          .getElementById(decodeURIComponent(window.location.hash.slice(1)))
          ?.scrollIntoView();
      } catch {
        /* A malformed fragment does not prevent reading the guide. */
      }
    }
  }, [rendered, codeTargets.length]);

  useEffect(() => {
    if (!rendered) return;
    const sections = Array.from(
      articleRef.current?.querySelectorAll("h2, h3") ?? [],
    );
    const update = () => {
      const offset =
        document.querySelector("header")?.getBoundingClientRect().bottom ?? 64;
      let current: Element | undefined;
      for (const section of sections) {
        if (section.getBoundingClientRect().top > offset + 64) break;
        current = section;
      }
      if (
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >=
          document.documentElement.scrollHeight - 1
      )
        current = sections.at(-1);
      setActiveSection(current?.id ?? "");
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [rendered]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/integration.md", {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) {
          const detail = (await response.text()).trim();
          throw new Error(
            `HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
          );
        }
        return response.text();
      })
      .then(setMarkdown)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError")
          return;
        setError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => controller.abort();
  }, [attempt]);

  return (
    <PageShell className="scroll-smooth">
      <PageHeader
        title="Integration"
        actions={
          <ButtonLink
            variant="secondary"
            size="sm"
            aria-label="Open Markdown for agents"
            href="/integration.md"
            target="_blank"
            rel="noreferrer"
          >
            Markdown
            <ArrowUpRight className="size-4" aria-hidden />
          </ButtonLink>
        }
      />
      {error && (
        <ErrorBox>
          Could not load integration documentation: {error}{" "}
          <button
            className="font-medium underline"
            onClick={() => {
              setError("");
              setAttempt((value) => value + 1);
            }}
          >
            Retry
          </button>
        </ErrorBox>
      )}
      {!error && !markdown && (
        <Panel className="p-6">
          <Loading className="justify-start">
            Loading integration documentation…
          </Loading>
        </Panel>
      )}
      {rendered && (
        <div className="grid min-w-0 grid-cols-1 items-start gap-5 lg:grid-cols-[248px_minmax(0,1fr)] lg:gap-12">
          {rendered.headings.length > 0 && (
            <aside
              className="min-w-0 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto"
              aria-label="On this page"
            >
              <p className="mb-2 hidden px-3 text-xs font-medium text-muted-foreground lg:block">
                On this page
              </p>
              <label className="flex items-center gap-3 text-sm text-muted-foreground lg:hidden">
                On this page
                <select
                  className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-foreground"
                  value={activeSection}
                  onChange={(event) => {
                    const id = event.target.value;
                    window.location.hash = id;
                    if (id) focusSection(id);
                    else window.scrollTo(0, 0);
                  }}
                >
                  <option value="">Overview</option>
                  {rendered.headings.map((heading) => (
                    <option key={heading.id} value={heading.id}>
                      {heading.title}
                    </option>
                  ))}
                </select>
              </label>
              <ul className="hidden gap-0.5 lg:grid">
                {rendered.headings.map((heading) => (
                  <li key={heading.id}>
                    <a
                      aria-current={
                        activeSection === heading.id ? "location" : undefined
                      }
                      className={`flex min-h-9 items-center rounded-lg px-3 py-1.5 text-sm leading-5 transition-colors hover:bg-muted hover:text-primary aria-[current]:bg-primary/8 aria-[current]:text-primary ${heading.depth === 2 ? "font-semibold" : "pl-6 text-muted-foreground"}`}
                      href={`#${heading.id}`}
                      onClick={() => focusSection(heading.id)}
                    >
                      {heading.title}
                    </a>
                  </li>
                ))}
              </ul>
            </aside>
          )}
          <div
            className={
              rendered.headings.length ? "min-w-0" : "min-w-0 lg:col-span-2"
            }
          >
            <MarkdownArticle html={rendered.html} articleRef={articleRef} />
          </div>
        </div>
      )}
      {rendered &&
        codeTargets.map((target, index) => {
          const block = rendered.blocks[index];
          return (
            block &&
            createPortal(
              <CodeBlock
                className="rounded-xl border border-border bg-card"
                code={block.code}
                language={block.language}
                wrap
                showLineNumbers={false}
                maxHeight={480}
                onCopy={() => writeClipboard(block.code)}
                onCopyError={(cause) =>
                  notify({
                    status: "error",
                    title: "Could not copy code",
                    description:
                      cause instanceof Error ? cause.message : String(cause),
                  })
                }
              />,
              target,
              String(index),
            )
          );
        })}
    </PageShell>
  );
}

// The sanitized HTML owns these nodes; memo keeps portal targets stable when
// code blocks or toast state update the surrounding React tree.
const MarkdownArticle = memo(function MarkdownArticle({
  html,
  articleRef,
}: {
  html: string;
  articleRef: RefObject<HTMLElement | null>;
}) {
  return (
    <article
      className="integration-markdown"
      ref={articleRef}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});
