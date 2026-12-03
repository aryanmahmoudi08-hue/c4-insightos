import { InteractiveSparkline } from "@/components/interactive-sparkline";
import { SPECTRUM_VAR, type SpectrumPosition } from "@/lib/spectrum";

export function TrendChart({
  data,
  labels,
  spectrum,
  variant = "line",
}: {
  data: number[];
  labels: string[];
  spectrum: SpectrumPosition;
  variant?: "line" | "bar";
}) {
  return (
    <div className="flex h-14 items-center px-1">
      <InteractiveSparkline
        data={data}
        labels={labels}
        variant={variant}
        width={220}
        height={42}
        stroke={SPECTRUM_VAR[spectrum]}
        fill={SPECTRUM_VAR[spectrum]}
        strokeWidth={1.5}
      />
    </div>
  );
}
