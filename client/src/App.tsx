import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import Navbar from './components/Navbar';
import NavbarTotal from './components/NavbarTotal';
import ScheduleStrip from './components/ScheduleStrip';
import FeedbackButton from './components/FeedbackButton';
import BroadcastBanner from './components/BroadcastBanner';
import { DraftPledgeProvider } from './context/DraftPledgeContext';
import { FeatureFlagsProvider } from './context/FeatureFlagsContext';
import { ThemeProvider } from './context/ThemeContext';
import { track } from './lib/tracing';
import { DonateEntry } from './pages/DonateFlow';
import PledgeReturn from './pages/PledgeReturn';
import MyWallet from './pages/MyWallet';
import Help from './pages/Help';
import Auctions from './pages/Auctions';
import AdminLayout from './pages/admin/AdminLayout';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminEvents from './pages/admin/AdminEvents';
import AdminChannels from './pages/admin/AdminChannels';
import AdminRewards from './pages/admin/AdminRewards';
import AdminPolls from './pages/admin/AdminPolls';
import AdminTargets from './pages/admin/AdminTargets';
import AdminMilestones from './pages/admin/AdminMilestones';
import AdminDonations from './pages/admin/AdminDonations';
import AdminDonationDetail from './pages/admin/AdminDonationDetail';
import AdminSimulate from './pages/admin/AdminSimulate';
import AdminDonors from './pages/admin/AdminDonors';
import AdminBlockedWords from './pages/admin/AdminBlockedWords';
import AdminFeedback from './pages/admin/AdminFeedback';
import AdminFeatureFlags from './pages/admin/AdminFeatureFlags';
import AdminPledges from './pages/admin/AdminPledges';
import AdminAuctions from './pages/admin/AdminAuctions';
import AdminDestinations from './pages/admin/AdminDestinations';
import AdminTokens from './pages/admin/AdminTokens';
import AdminHelp from './pages/admin/AdminHelp';
import ModeratorLayout from './pages/moderator/ModeratorLayout';
import ModeratorBanner from './pages/moderator/ModeratorBanner';
import ModeratorHelp from './pages/moderator/ModeratorHelp';
import ModeratorDashboard from './pages/moderator/ModeratorDashboard';
import ModeratorEvents from './pages/moderator/ModeratorEvents';
import ModeratorChannels from './pages/moderator/ModeratorChannels';
import ModeratorPolls from './pages/moderator/ModeratorPolls';
import ModeratorRewards from './pages/moderator/ModeratorRewards';
import ModeratorTargets from './pages/moderator/ModeratorTargets';
import ModeratorClaims from './pages/moderator/ModeratorClaims';
import ModeratorUnusedPoolMoney from './pages/moderator/ModeratorUnusedPoolMoney';
import ModeratorDonations from './pages/moderator/ModeratorDonations';
import ModeratorAuctions from './pages/moderator/ModeratorAuctions';
// Throwaway prototype route: what the staff poll-option picture step could look like.
// Never shipped — the route only exists in a dev build (see `prototype/poll-images`).
import PollImagesPrototype from './prototype/poll-images';
/** Fires a `page_view` span on every client-side route change. */
function PageViewTracker() {
  const location = useLocation();
  useEffect(() => {
    track('page_view', { 'page.path': location.pathname, 'page.title': document.title });
  }, [location.pathname]);
  return null;
}

export default function App() {
  return (
    <BrowserRouter>
      <FeatureFlagsProvider>
        <ThemeProvider>
          <Routes>
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<AdminDashboard />} />
              <Route path="donors" element={<AdminDonors />} />
              <Route path="events" element={<AdminEvents />} />
              <Route path="channels" element={<AdminChannels />} />
              <Route path="rewards" element={<AdminRewards />} />
              <Route path="polls" element={<AdminPolls />} />
              <Route path="targets" element={<AdminTargets />} />
              {/* Deprecated #510 path aliases. */}
              <Route path="goals" element={<Navigate to="/admin/targets" replace />} />
              <Route path="milestones" element={<AdminMilestones />} />
              <Route path="donations" element={<AdminDonations />} />
              <Route path="donations/:id" element={<AdminDonationDetail />} />
              <Route path="add-donation" element={<AdminSimulate />} />
              <Route path="pledges" element={<AdminPledges />} />
              <Route path="blocked-words" element={<AdminBlockedWords />} />
              <Route path="feedback" element={<AdminFeedback />} />
              <Route path="feature-flags" element={<AdminFeatureFlags />} />
              <Route path="auctions" element={<AdminAuctions />} />
              <Route path="destinations" element={<AdminDestinations />} />
              <Route path="tokens" element={<AdminTokens />} />
              <Route path="help" element={<AdminHelp />} />
            </Route>
            <Route path="/moderate" element={<ModeratorLayout />}>
              <Route index element={<ModeratorDashboard />} />
              <Route path="banner" element={<ModeratorBanner />} />
              <Route path="events" element={<ModeratorEvents />} />
              <Route path="channels" element={<ModeratorChannels />} />
              <Route path="polls" element={<ModeratorPolls />} />
              <Route path="rewards" element={<ModeratorRewards />} />
              <Route path="targets" element={<ModeratorTargets />} />
              <Route path="goals" element={<Navigate to="/moderate/targets" replace />} />
              <Route path="claims" element={<ModeratorClaims />} />
              <Route path="unused-pool-money" element={<ModeratorUnusedPoolMoney />} />
              <Route path="donations" element={<ModeratorDonations />} />
              <Route path="auctions" element={<ModeratorAuctions />} />
              <Route path="help" element={<ModeratorHelp />} />
            </Route>
            {import.meta.env.DEV && (
              <Route path="/prototype/poll-images" element={<PollImagesPrototype />} />
            )}
            <Route
              path="*"
              element={
                <div className="min-h-screen flex flex-col">
                  <BroadcastBanner />
                  <DraftPledgeProvider>
                    <PageViewTracker />
                    {/* The total raised on every donor page (#581); staff
                        shells render the plain Navbar without the slot. */}
                    <Navbar total={<NavbarTotal />} />
                    <ScheduleStrip />
                    <FeedbackButton />
                    <div className="flex-1">
                      <Routes>
                        {/* #576: / opens the donate flow itself. The landing
                            page is gone; once the Event and Stream are known
                            the URL becomes /donate/<event>/<stream>. */}
                        <Route path="/" element={<DonateEntry />} />
                        <Route path="/donate/:eventSlug?/:channelSlug?" element={<DonateEntry />} />
                        <Route path="/pledge/:token" element={<PledgeReturn />} />
                        <Route path="/wallet" element={<MyWallet />} />
                        <Route path="/help" element={<Help />} />
                        <Route path="/rewards" element={<DonateEntry tab="rewards" />} />
                        <Route path="/polls" element={<DonateEntry tab="polls" />} />
                        <Route path="/targets" element={<DonateEntry tab="targets" />} />
                        <Route path="/goals" element={<DonateEntry tab="targets" />} />
                        <Route path="/auctions" element={<Auctions />} />
                      </Routes>
                    </div>
                  </DraftPledgeProvider>
                </div>
              }
            />
          </Routes>
        </ThemeProvider>
      </FeatureFlagsProvider>
    </BrowserRouter>
  );
}
