import { Area, AreaChart, ResponsiveContainer } from "recharts";

interface SparklineProps {
  seed: number;
  status: "up" | "down" | "unknown";
}

export function Sparkline({ seed, status }: SparklineProps) {
  const data = Array.from({ length: 14 }, (_, index) => ({
    value: Math.max(12, seed + Math.sin(index * 1.7) * seed * 0.18 + (index % 3) * 4),
  }));
  const color = status === "down" ? "#ea2261" : status === "up" ? "#533afd" : "#8a9aaf";
  return (
    <div className="sparkline" aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 480, height: 86 }}>
        <AreaChart data={data}>
          <defs>
            <linearGradient id={`spark-${seed}-${status}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area
            dataKey="value"
            type="monotone"
            stroke={color}
            strokeWidth={2}
            fill={`url(#spark-${seed}-${status})`}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
