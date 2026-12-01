export default function StatusBadge({ active }: { active: boolean | null | undefined }) {
  return (
    <span
      className="font-data text-xs font-bold px-2 py-0.5 rounded-sm"
      style={
        active
          ? { background: 'var(--ok-tint)', color: 'var(--ok-text)' }
          : { background: 'var(--danger-tint)', color: 'var(--danger-text)' }
      }
    >
      {active ? 'active' : 'inactive'}
    </span>
  );
}
