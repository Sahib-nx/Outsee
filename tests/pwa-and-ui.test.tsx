import fs from "node:fs";
import path from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import manifest from "@/app/manifest";
import { Logo } from "@/components/layout/logo";
import { MobileBottomNav } from "@/components/layout/nav-links";
import { GroupCard } from "@/features/groups/components/group-card";
import { OutingCard } from "@/features/outings/components/outing-card";

vi.mock("next/navigation", () => ({
  usePathname: () => "/groups",
}));

describe("PWA configuration & responsive UI components", () => {
  it("exports a valid standalone Web App Manifest with Outsee branding and maskable icon", () => {
    const data = manifest();
    expect(data.name).toContain("Outsee");
    expect(data.short_name).toBe("Outsee");
    expect(data.display).toBe("standalone");
    expect(data.start_url).toBe("/dashboard");
    expect(data.icons?.some((i) => i.sizes === "192x192")).toBe(true);
    expect(data.icons?.some((i) => i.sizes === "512x512" && i.purpose === "maskable")).toBe(true);
  });

  it("uses the supplied Outsee logo asset in the shared Logo component", () => {
    render(<Logo />);
    const logo = screen.getByRole("img", { name: "Outsee" });
    expect(logo.getAttribute("src")).toContain("logo.png");
    expect(logo).toHaveAttribute("width", "1536");
    expect(logo).toHaveAttribute("height", "1024");
  });

  it("has valid generated square PNG icons on disk sourced from the supplied logo", () => {
    const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const iconsDir = path.resolve(process.cwd(), "public", "icons");

    const suppliedLogo = fs.readFileSync(path.join(iconsDir, "logo.png"));
    expect(suppliedLogo.subarray(0, 8).equals(pngSignature)).toBe(true);
    expect(suppliedLogo.readUInt32BE(16)).toBe(1536);
    expect(suppliedLogo.readUInt32BE(20)).toBe(1024);

    for (const [file, size] of [
      ["icon-192.png", 192],
      ["icon-512.png", 512],
      ["icon-maskable-512.png", 512],
      ["apple-touch-icon.png", 180],
    ] as const) {
      const fullPath = path.join(iconsDir, file);
      expect(fs.existsSync(fullPath)).toBe(true);
      const buf = fs.readFileSync(fullPath);
      expect(buf.subarray(0, 8).equals(pngSignature)).toBe(true);
      expect(buf.readUInt32BE(16)).toBe(size);
      expect(buf.readUInt32BE(20)).toBe(size);
    }
  });

  it("never caches private/auth/RSC/API routes in the service worker", () => {
    const sw = fs.readFileSync(path.resolve(process.cwd(), "public", "sw.js"), "utf8");
    expect(sw).toContain("/offline");
    for (const prefix of ["/dashboard", "/groups", "/outings", "/profile", "/auth", "/api"]) {
      expect(sw).toContain(`"${prefix}"`);
    }
    expect(sw).toContain('request.headers.get("RSC") === "1"');
    expect(sw).toContain('request.headers.get("Next-Action")');
  });

  it("renders mobile bottom navigation with accessible active state and 44px touch targets", () => {
    render(<MobileBottomNav />);
    const groupsLink = screen.getByRole("link", { name: "Groups" });
    expect(groupsLink).toHaveAttribute("aria-current", "page");
    expect(groupsLink.className).toContain("min-h-[44px]");
  });

  it("renders GroupCard and OutingCard with accurate details", () => {
    render(
      <>
        <GroupCard
          group={{
            id: "g-1",
            name: "Alpine Crew",
            slug: "alpine-crew",
            description: "High-altitude weekend treks",
            visibility: "private",
            role: "owner",
            joinedAt: "2026-12-01T00:00:00Z",
            createdAt: "2026-12-01T00:00:00Z",
          }}
        />
        <OutingCard
          outing={{
            id: "o-1",
            groupId: "g-1",
            groupName: "Alpine Crew",
            title: "Sunrise Ridge Hike",
            description: null,
            activityType: "trekking",
            status: "confirmed",
            proposedDate: "2027-01-20",
            endDate: null,
            destinationName: "Eagle Peak",
            createdAt: "2026-12-02T00:00:00Z",
          }}
        />
      </>,
    );

    expect(screen.getAllByText("Alpine Crew")).toHaveLength(2);
    expect(screen.getByText("Owner")).toBeInTheDocument();
    expect(screen.getByText("Sunrise Ridge Hike")).toBeInTheDocument();
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(screen.getByText("Eagle Peak")).toBeInTheDocument();
  });
});
