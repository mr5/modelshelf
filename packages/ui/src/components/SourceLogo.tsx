import { Folder, Globe } from "lucide-react";
import { siGithub, siHuggingface, siKaggle, siModelscope } from "simple-icons";
import type { Provider } from "../types.ts";

const providers: Array<{ value: Provider; label: string }> = [
  { value: "huggingface", label: "Hugging Face Hub" },
  { value: "modelscope-cn", label: "ModelScope CN" },
  { value: "modelscope-ai", label: "ModelScope AI" },
  { value: "github-release", label: "GitHub Releases" },
  { value: "kaggle", label: "Kaggle Models" },
  { value: "http", label: "Generic HTTP" },
  { value: "filesystem", label: "Filesystem import" },
];

export function providerLabel(provider: Provider): string {
  return providers.find((item) => item.value === provider)?.label ?? provider;
}

const providerLogos: Partial<Record<Provider, { hex: string; path: string }>> =
  {
    huggingface: siHuggingface,
    "modelscope-cn": siModelscope,
    "modelscope-ai": siModelscope,
    "github-release": siGithub,
    kaggle: siKaggle,
  };

export function SourceLogo({ provider }: { provider: Provider }) {
  const logo = providerLogos[provider];
  if (!logo) {
    const Icon = provider === "http" ? Globe : Folder;
    return <Icon className="size-4 shrink-0" aria-hidden />;
  }
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill={provider === "github-release" ? "currentColor" : `#${logo.hex}`}
    >
      <path d={logo.path} />
    </svg>
  );
}

export const sourceOptions: Array<{ value: Provider | ""; label: string }> = [
  { value: "", label: "All sources" },
  ...providers,
];
