import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import { ObjectionInstrument } from "@/components/objection-instrument";
import { ChartTooltip } from "@/components/chart-tooltip";
import {
  ResponsiveContainer,
  Tooltip,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
  Legend,
} from "recharts";
import type { ActivityModuleState } from "./use-activity-module";

/** Objection frequency, 7-day momentum and the scorecard tabs. */
export function ActivityDeepDiveTabs({ p }: { p: ActivityModuleState }) {
  const {
    isDialer,
    allRows,
    faqVideos,
    parseObjections,
    objectionEntries,
    momentum,
    scorecard,
    scorecardNames,
    radarColors,
  } = p;
  return (
    <Tabs defaultValue="objections">
      <TabsList>
        <TabsTrigger value="objections">Objection frequency</TabsTrigger>
        <TabsTrigger value="momentum">Momentum (7d)</TabsTrigger>
        <TabsTrigger value="scorecard">
          {isDialer ? "Dialer scorecard" : "Setter scorecard"}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="objections">
        <ObjectionInstrument
          title="Most-logged objections · feeds content strategy"
          entries={objectionEntries}
          totalLogged={(allRows ?? []).reduce(
            (s, r) => s + parseObjections(r.objections).length,
            0,
          )}
          resolvedTracked={false}
          resolvedGapNote={`Resolved-rate isn't tracked for ${isDialer ? "Inbound Dialer" : "DM Setter"} calls yet — would need per-call objection logging for ${isDialer ? "dialers" : "setters"}, not just daily rollups. (Logged as a follow-up.)`}
          faqVideos={faqVideos}
          emptyLabel="No objections logged yet. Add them to daily entries (comma-separated) to see patterns."
        />
      </TabsContent>

      <TabsContent value="momentum">
        <div className="rounded-lg border border-border bg-card overflow-hidden">
          <div className="px-4 py-2.5 border-b border-border bg-muted/30 text-xs font-semibold uppercase tracking-wider">
            7-day rolling momentum vs personal best
          </div>
          <div className="divide-y divide-border">
            {momentum.length === 0 && (
              <div className="p-10 text-center text-sm text-muted-foreground">
                Log activity over multiple days to see momentum.
              </div>
            )}
            {momentum.map((m) => {
              const Icon = m.score >= 80 ? TrendingUp : m.score >= 50 ? Minus : TrendingDown;
              const tone =
                m.score >= 80
                  ? "text-[color:var(--color-success)]"
                  : m.score >= 50
                    ? "text-muted-foreground"
                    : "text-destructive";
              return (
                <div key={m.name} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{m.name}</div>
                    <div className="text-2xs text-muted-foreground">
                      avg {m.recentAvg} sets/day last 7d · best day {m.best}
                    </div>
                  </div>
                  <div
                    className={`flex items-center gap-1.5 font-sans tabular-nums text-sm font-semibold ${tone}`}
                  >
                    <Icon className="h-4 w-4" />
                    {m.score}%
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </TabsContent>

      <TabsContent value="scorecard">
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="mb-3">
            <div className="text-sm font-semibold">
              {isDialer ? "Dialer scorecard" : "Setter scorecard"} · Sets / Show / Close / Qual
            </div>
            <div className="text-xs text-muted-foreground">
              Normalized 0–100. Sets is relative to top performer.
            </div>
          </div>
          {scorecardNames.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted-foreground">No data yet.</div>
          ) : (
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <RadarChart data={scorecard}>
                  <PolarGrid stroke="var(--border)" />
                  <PolarAngleAxis dataKey="axis" stroke="var(--muted-foreground)" fontSize={11} />
                  <PolarRadiusAxis
                    stroke="var(--muted-foreground)"
                    fontSize={9}
                    angle={30}
                    domain={[0, 100]}
                  />
                  {scorecardNames.slice(0, 5).map((name, i) => (
                    <Radar
                      key={name}
                      name={name}
                      dataKey={name}
                      stroke={radarColors[i]}
                      fill={radarColors[i]}
                      fillOpacity={0.25}
                    />
                  ))}
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Tooltip content={<ChartTooltip />} />
                </RadarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </TabsContent>
    </Tabs>
  );
}
