import Card from '../components/Card';
import { REWARD_TYPE_DEFINITIONS } from '../lib/rewardTypeDefinitions';

/** The event organizers' address, defined once (#575). */
const ORG_EMAIL = 'orgs@esamarathon.com';

function OrgEmail() {
  return (
    <a className="underline text-off-white" href={`mailto:${ORG_EMAIL}`}>
      {ORG_EMAIL}
    </a>
  );
}

function Section({
  title,
  id,
  children,
}: {
  title: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <Card id={id} className="mb-6">
      <h2 className="font-display text-3xl uppercase text-off-white mb-3">{title}</h2>
      <div className="space-y-3 font-body text-sm text-off-white/55">{children}</div>
    </Card>
  );
}

function Term({ children }: { children: React.ReactNode }) {
  return <strong className="text-off-white">{children}</strong>;
}

export default function Help() {
  return (
    <div className="max-w-2xl mx-auto p-8">
      <h1 className="font-display text-4xl uppercase mb-6">Help</h1>

      <Section title="Incentive types & categories" id="reward-types">
        <p>
          The donate flow is organized into three categories: <Term>rewards</Term>,{' '}
          <Term>polls</Term>, and <Term>targets</Term>.
        </p>
        <p>
          <Term>How your donation counts</Term>
        </p>
        <p>
          Your full donation counts in each category. A $25 donation can get $25 of rewards, cast
          $25 of poll votes and put $25 toward targets.
        </p>
        <p>
          If you pick polls or targets but don't use the full amount, the rest is added to your
          picks in proportion. If you pick no target, it goes to the stream's current targets; if
          you pick no poll, it can go to the poll ending soonest, just enough to tie the leading
          option. The review marks this money “(auto-assigned)”, and you can remove it with the ✕ —
          one for polls and one for targets — and then only the amounts you typed count. If you
          write a message, the review shows no such automatic row in a category where you picked
          nothing: your message may ask for something else (a runner's choice), so that money waits
          for a moderator instead. A target never gets more than it needs. Money no incentive
          receives stays unallocated: a moderator can assign it, for example to fix a donor's
          mistake. Unused reward money doesn't carry over.
        </p>
        <p>
          <Term>Rewards</Term> are fixed-cost items you select. Each has one of four types:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <Term>Digital</Term> — {REWARD_TYPE_DEFINITIONS.DIGITAL}.
          </li>
          <li>
            <Term>Physical</Term> — {REWARD_TYPE_DEFINITIONS.PHYSICAL}.
          </li>
          <li>
            <Term>Shoutout</Term> — {REWARD_TYPE_DEFINITIONS.SHOUTOUT}.
          </li>
          <li>
            <Term>Custom</Term> — {REWARD_TYPE_DEFINITIONS.CUSTOM}.
          </li>
        </ul>
        <p>Rewards may have a limited quantity and can sell out.</p>
        <p>
          <Term>Polls</Term> let you fund a vote toward an option you support (minimum $1.00). Some
          polls also allow a <Term>custom write-in</Term> option, funded the same way; write-ins are
          either approved automatically or held for moderator review.
        </p>
        <p>
          <Term>Targets</Term> are pooled totals. You put any amount (minimum $1.00) toward a
          target, which completes once fully funded.
        </p>
        <p>
          Every donation is routed to exactly one <Term>stream</Term>. An incentive is either shared
          (available on every stream of its event) or tied to a specific stream, and you can't mix
          incentives from two streams in one donation.
        </p>
      </Section>

      <Section title="Wallet & payments">
        <p>
          There are no accounts or passwords. Your wallet is identified by email and unlocked with
          the link in your donation email. You can also sign in with Discord.
        </p>
        <p>
          <Term>Wallet credit</Term>
        </p>
        <p>
          Most donations don't create wallet credit. You get it when a donation is refunded to your
          wallet. It's applied automatically to your next donation when you're signed in, and you
          pay only the rest. It can't pay for physical rewards.
        </p>
        <p>
          Your wallet link stays the same after each donation. If it stops working, use the one in
          your newest donation email.
        </p>
        <p>
          If your wallet credit covers your entire donation, it is fulfilled immediately — no
          payment is taken.
        </p>
        <p>
          Payments are handled by Stripe's hosted checkout, so your card details never touch this
          platform.
        </p>
      </Section>

      <Section title="Refunds and reversals">
        <p>
          If a vote, target amount or reward is reversed, or your write-in is rejected, you get{' '}
          <Term>Pool credit</Term>. You can spend it in the same category until the event ends, but
          not on physical rewards.
        </p>
        <p>
          For refund questions, email the event organizers at <OrgEmail />.
        </p>
      </Section>

      <Section title="Physical items">
        <p>
          Physical rewards are shipped items. Shipping is arranged through Stripe's checkout; this
          platform does not collect or store your shipping address.
        </p>
        <p>
          After your donation is fulfilled, the claim appears in your wallet as <Term>pending</Term>
          . The team ships the item and marks it <Term>fulfilled</Term> once it's on its way.
        </p>
      </Section>

      <Section title="Your data (GDPR)" id="your-data-gdpr">
        <p>
          This platform stores only what it needs to route your donation: your email address, an
          optional donor name, and any comment or write-in you submit. It never collects or stores
          your shipping address. There are no passwords. Card details are held by Stripe, never by
          this platform.
        </p>
        <p>
          We never use your email for marketing, never sell it, and share it only with Stripe, our
          payment processor.
        </p>
        <p>
          Beyond your donation, we may also email you an auction offer if you win a bid, or a
          sign-in link if you request one.
        </p>
        <p>
          Moderators never see your email address — only admins can. To request access to,
          correction of, or deletion of your personal data, contact the event organizers at{' '}
          <OrgEmail />. An admin can freeze your account (blocking spending and sign-in) or revoke
          its access token while a request is processed.
        </p>
      </Section>
    </div>
  );
}
