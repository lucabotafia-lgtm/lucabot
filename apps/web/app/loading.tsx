import { SkCard } from "@/components/ui";

export default function Loading() {
  return (
    <div style={{ display: "grid", gap: 10 }} aria-busy="true">
      <SkCard lines={2} tall />
      <SkCard lines={3} />
    </div>
  );
}
