import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { AiSettingsPanel } from "@/features/ai/components/ai-settings-panel";
import { getUserAiSettings } from "@/features/ai/queries";

export const metadata = {
  title: "AI Settings",
};

export default async function AiSettingsPage() {
  const settings = await getUserAiSettings();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Link
        href="/assistant"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to AI Companion
      </Link>

      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-ink">AI Settings</h1>
        <p className="text-sm text-ink-muted">
          Bring your own Google Gemini or NVIDIA Nemotron API key.
        </p>
      </header>

      <AiSettingsPanel settings={settings} />
    </div>
  );
}
