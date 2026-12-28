// Minimal inline stroke-icon set for the admin/moderator sidebars. Kept as
// plain hand-drawn SVGs (no icon library dependency) — 20x20 viewBox,
// 1.5 stroke width, currentColor so they inherit the nav link's text color.
import type { ReactNode, SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function base(children: ReactNode, props: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      {children}
    </svg>
  );
}

export function DashboardIcon(props: IconProps) {
  return base(
    <>
      <rect x="2.5" y="2.5" width="6" height="6" rx="1" />
      <rect x="11.5" y="2.5" width="6" height="6" rx="1" />
      <rect x="2.5" y="11.5" width="6" height="6" rx="1" />
      <rect x="11.5" y="11.5" width="6" height="6" rx="1" />
    </>,
    props,
  );
}

export function UsersIcon(props: IconProps) {
  return base(
    <>
      <circle cx="10" cy="6.5" r="3" />
      <path d="M3.5 17c0-3.038 2.91-5.5 6.5-5.5s6.5 2.462 6.5 5.5" />
    </>,
    props,
  );
}

export function GiftIcon(props: IconProps) {
  return base(
    <>
      <rect x="3" y="8" width="14" height="9" rx="1" />
      <path d="M3 8h14M10 8v9M10 8c-1.2-3-3-4-4-3.2-1 .8-.2 3.2 4 3.2ZM10 8c1.2-3 3-4 4-3.2 1 .8.2 3.2-4 3.2Z" />
    </>,
    props,
  );
}

export function PollIcon(props: IconProps) {
  return base(
    <>
      <path d="M4 17V9M10 17V3M16 17v-6" />
    </>,
    props,
  );
}

export function TargetIcon(props: IconProps) {
  return base(
    <>
      <circle cx="10" cy="10" r="7" />
      <circle cx="10" cy="10" r="3.5" />
      <circle cx="10" cy="10" r="0.75" fill="currentColor" />
    </>,
    props,
  );
}

export function ReceiptIcon(props: IconProps) {
  return base(
    <>
      <path d="M5 2.5h10v15l-2-1.2-1.5 1.2-1.5-1.2-1.5 1.2-1.5-1.2-2 1.2v-15Z" />
      <path d="M7 6.5h6M7 9.5h6M7 12.5h4" />
    </>,
    props,
  );
}

export function ClipboardIcon(props: IconProps) {
  return base(
    <>
      <rect x="4.5" y="3.5" width="11" height="14" rx="1" />
      <path d="M7.5 3.5V2.75a.75.75 0 0 1 .75-.75h3.5a.75.75 0 0 1 .75.75V3.5" />
      <path d="M7 8.5h6M7 11.5h6M7 14.5h4" />
    </>,
    props,
  );
}

export function KeyIcon(props: IconProps) {
  return base(
    <>
      <circle cx="6.5" cy="10" r="2.75" />
      <path d="M9.25 10h7.5" />
      <path d="M13.5 10v2.5" />
      <path d="M16 10v2" />
    </>,
    props,
  );
}

export function ShareIcon(props: IconProps) {
  return base(
    <>
      <circle cx="5" cy="10" r="2" />
      <circle cx="15" cy="4.5" r="2" />
      <circle cx="15" cy="15.5" r="2" />
      <path d="M6.8 8.8l6.4-3.1M6.8 11.2l6.4 3.1" />
    </>,
    props,
  );
}

export function BanIcon(props: IconProps) {
  return base(
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M5 5l10 10" />
    </>,
    props,
  );
}

export function PlayIcon(props: IconProps) {
  return base(
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M8.5 7l5 3-5 3V7Z" fill="currentColor" stroke="none" />
    </>,
    props,
  );
}

/** Fulfilled receipt — a plain check mark (#575). */
export function CheckIcon(props: IconProps) {
  return base(<path d="M4 10.5l4 4 8-8" />, props);
}

export function CheckBadgeIcon(props: IconProps) {
  return base(
    <>
      <path d="M10 2.5l1.9 1 2.1-.4 1 1.9 1.9 1-.4 2.1 1 1.9-1.9 1 .4 2.1-1.9 1-1 1.9-2.1-.4-1.9 1-1.9-1-2.1.4-1-1.9-1.9-1 .4-2.1-1-1.9 1.9-1-.4-2.1 1.9-1 1-1.9 2.1.4 1.9-1Z" />
      <path d="M7.2 10.2l1.8 1.8 3.8-3.8" />
    </>,
    props,
  );
}

export function ChevronsLeftIcon(props: IconProps) {
  return base(
    <>
      <path d="M12.5 4.5 6.5 10l6 5.5M8 4.5 2 10l6 5.5" />
    </>,
    props,
  );
}

export function ChevronsRightIcon(props: IconProps) {
  return base(
    <>
      <path d="M7.5 4.5 13.5 10l-6 5.5M12 4.5 18 10l-6 5.5" />
    </>,
    props,
  );
}

export function HomeIcon(props: IconProps) {
  return base(
    <>
      <path d="M3 9.5L10 3l7 6.5V17a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5z" />
      <path d="M7.5 18V12h5v6" />
    </>,
    props,
  );
}

export function LogoutIcon(props: IconProps) {
  return base(
    <>
      <path d="M8 17H4.5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1H8" />
      <path d="M13 14l4-4-4-4M17 10H7" />
    </>,
    props,
  );
}

export function ChevronDownIcon(props: IconProps) {
  return base(<path d="M5 7.5 10 12.5 15 7.5" />, props);
}

export function ChevronRightIcon(props: IconProps) {
  return base(<path d="M7.5 4.5 13 10l-5.5 5.5" />, props);
}

export function InfoIcon(props: IconProps) {
  return base(
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 9v4M10 6.5v.01" />
    </>,
    props,
  );
}

export function AlertIcon(props: IconProps) {
  return base(
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 6v5M10 13.5v.01" />
    </>,
    props,
  );
}

export function BroadcastIcon(props: IconProps) {
  return base(
    <>
      <path d="M10 3.5A6.5 6.5 0 0 1 16.5 10" />
      <path d="M10 6A3 3 0 0 1 13 9" />
      <circle cx="10" cy="10" r="1.5" />
      <path d="M10 10v6" />
    </>,
    props,
  );
}

/** Auctions — gavel over a sound block (#238: one distinct icon per nav item). */
export function AuctionIcon(props: IconProps) {
  return base(
    <>
      <path d="M5.5 6.5l3.2-3.2 4.4 4.4-3.2 3.2z" />
      <path d="M9.4 11.2 16 17.8" />
      <path d="M13.5 17.8H18" />
    </>,
    props,
  );
}

/** Blocked words — a shield with an X (#238). */
export function ShieldIcon(props: IconProps) {
  return base(
    <>
      <path d="M10 2.5l6.5 2.5v4.5c0 4.5-3 7.5-6.5 8.5-3.5-1-6.5-4-6.5-8.5V5z" />
      <path d="M7.7 7.7l4.6 4.6M12.3 7.7l-4.6 4.6" />
    </>,
    props,
  );
}

/** Feedback — a speech bubble (#238). */
export function ChatIcon(props: IconProps) {
  return base(<path d="M17.5 9.5a7 7 0 0 1-7 7H3.5l1.6-2.4A7 7 0 1 1 17.5 9.5z" />, props);
}

/** Feature flags — two sliders (#238). */
export function SlidersIcon(props: IconProps) {
  return base(
    <>
      <path d="M3 6.5h7M13.5 6.5H17M3 13.5h2.5M9 13.5h8" />
      <circle cx="11.5" cy="6.5" r="2" />
      <circle cx="7" cy="13.5" r="2" />
    </>,
    props,
  );
}

/** Donations & claims — a banknote (#238). */
export function MoneyIcon(props: IconProps) {
  return base(
    <>
      <rect x="2.5" y="5.5" width="15" height="9" rx="1.5" />
      <circle cx="10" cy="10" r="2" />
      <path d="M5.5 8.5v3M14.5 8.5v3" />
    </>,
    props,
  );
}

/** Add donation — plus in a circle (#238). */
export function PlusCircleIcon(props: IconProps) {
  return base(
    <>
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 6.5v7M6.5 10h7" />
    </>,
    props,
  );
}
