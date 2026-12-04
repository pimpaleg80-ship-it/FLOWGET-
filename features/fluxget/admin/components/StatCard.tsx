interface StatCardProps {
  label: string;
  value: string | number;
  meta: string;
}

export function StatCard({ label, value, meta }: StatCardProps) {
  return (
    <div className="fx-pane grid gap-1.5 px-5 py-4">
      <p className="fx-m text-[12.5px] font-semibold">{label}</p>
      <p className="text-[26px] font-semibold leading-[1.1] tracking-[-0.025em]">{value}</p>
      <p className="fx-f text-[12.5px]">{meta}</p>
    </div>
  );
}
