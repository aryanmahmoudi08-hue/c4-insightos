import { createFileRoute, redirect, useSearch } from "@tanstack/react-router";
import { TopBar } from "@/components/app-sidebar";
import { DemoModeBanner } from "@/components/demo-mode-banner";
import { ContentBoard } from "@/components/content-dash/content-board";
import { useDemoMode } from "@/hooks/use-demo-mode";

/**
 * Content Command Center: every social and ad channel the workspace uses,
 * and the leads and cash each one brought in (components/content-dash).
 *
 * `?section=` jumps to a part of the page: content-overview (Main Content
 * Hub), content-cash, or channel-<instagram|tiktok|youtube|linkedin|meta>.
 * Links from before the rebuild pointed at Traffic / Attribution sections
 * that used to be embedded here; those go to the standalone pages now.
 */
export const Route = createFileRoute("/_authenticated/content")({
  component: ContentPage,
  validateSearch: (s: Record<string, unknown>): { section?: string } => ({
    section: typeof s.section === "string" ? s.section : undefined,
  }),
  beforeLoad: ({ search }) => {
    const section = (search as { section?: string }).section ?? "";
    if (section.startsWith("traffic-")) throw redirect({ to: "/traffic" });
    if (section.startsWith("attribution-") || section === "detailed-records")
      throw redirect({ to: "/attribution" });
  },
});

function ContentPage() {
  const { demoMode } = useDemoMode();
  const { section } = useSearch({ strict: false }) as { section?: string };
  return (
    <>
      <TopBar
        title="Content Command Center"
        subtitle="Every channel's reach and growth, and the leads and cash each one brings in"
        showDateRange
      />
      <div className="space-y-4 p-6">
        <DemoModeBanner demoMode={demoMode} />
        <ContentBoard section={section} />
      </div>
    </>
  );
}
