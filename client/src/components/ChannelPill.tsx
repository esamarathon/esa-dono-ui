interface ChannelPillProps {
  label: string;
}

export default function ChannelPill({ label }: ChannelPillProps) {
  return (
    <span
      className="font-mono text-sm px-2 py-0.5 rounded-sm font-bold"
      style={{
        background: 'var(--border)',
        color: 'var(--text)',
        opacity: 0.7,
      }}
    >
      {label}
    </span>
  );
}
