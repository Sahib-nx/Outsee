import Link from "next/link";
import { Plus } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/layout/logo";
import { MobileBottomNav, SidebarNavLinks } from "@/components/layout/nav-links";
import { NavigationProgressBar } from "@/components/layout/navigation-progress";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { InstallPrompt } from "@/components/pwa/install-prompt";

interface AppShellProps {
  children: React.ReactNode;
  userDisplayName: string;
  userAvatarUrl?: string | null;
}

export function AppShell({ children, userDisplayName, userAvatarUrl }: AppShellProps) {
  return (
    <div className="min-h-dvh bg-bg text-ink md:flex">
      <NavigationProgressBar />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-ink focus:shadow-elevated"
      >
        Skip to content
      </a>
      {/* Persistent Desktop Sidebar */}
      <aside className="hidden md:sticky md:top-0 md:flex md:h-dvh md:w-64 md:shrink-0 md:flex-col md:border-r md:border-border md:bg-surface md:px-4 md:py-5">
        <div className="mb-6 flex items-center justify-between px-1">
          <Link href="/dashboard" prefetch className="rounded-md focus-visible:outline-2">
            <Logo />
          </Link>
          <ThemeToggle />
        </div>

        <Button asChild className="mb-5 w-full justify-center">
          <Link href="/outings/new" prefetch>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New outing
          </Link>
        </Button>

        <div className="flex-1">
          <SidebarNavLinks />
        </div>

        <div className="mt-4 space-y-3 border-t border-border pt-4">
          <InstallPrompt compact />
          <Link
            href="/profile"
            prefetch
            className="flex items-center gap-3 rounded-lg p-2 transition-colors hover:bg-surface-muted"
          >
            <Avatar src={userAvatarUrl} name={userDisplayName} size="sm" eager />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-ink">{userDisplayName}</p>
              <p className="text-xs text-ink-muted">View profile</p>
            </div>
          </Link>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Mobile Top Header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-surface/95 px-4 backdrop-blur-sm md:hidden">
          <Link href="/dashboard" prefetch>
            <Logo />
          </Link>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <Link
              href="/profile"
              prefetch
              aria-label="Open profile"
              className="rounded-full p-0.5 focus-visible:outline-2"
            >
              <Avatar src={userAvatarUrl} name={userDisplayName} size="sm" eager />
            </Link>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-5xl flex-1 px-4 py-5 pb-24 focus:outline-none md:px-8 md:py-8 md:pb-10"
        >
          {children}
        </main>
      </div>

      {/* Persistent Mobile Bottom Navigation */}
      <MobileBottomNav />
    </div>
  );
}
