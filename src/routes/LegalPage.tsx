import type { ReactNode } from 'react';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

type LegalPageKind = 'about' | 'terms' | 'privacy';

// Assembled at render time: the app is client-rendered, so the address is not in the served HTML,
// and it is not one string in the bundle (keeps simple scrapers from harvesting it).
const CONTACT_PARTS = ['couchwave', 'deramcreative', 'com'];
function ContactEmail() {
  const email = `${CONTACT_PARTS[0]}@${CONTACT_PARTS[1]}.${CONTACT_PARTS[2]}`;
  return <a href={`mailto:${email}`}>{email}</a>;
}

function CopyLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

export function LegalPage({ page }: { page: LegalPageKind }) {
  useDocumentTitle({ about: 'About', terms: 'Terms', privacy: 'Privacy' }[page]);
  if (page === 'about') {
    return (
      <article className="legal-page">
        <span className="guide-header__kicker">THE STORY</span>
        <h1>About CouchWave</h1>
        <p><strong>CouchWave</strong> (<em>“Tune In... Sit Back”</em>) is a free, lean-back guide for watching curated YouTube creator channels on a shared schedule.</p>
        <p>All videos are streamed directly from YouTube through the official YouTube embedded player. CouchWave does not host, download, modify, or re-stream any video content, and does not place ads over or alongside playback. Every channel and video belongs to its respective creator.</p>
        <p><strong>CouchWave is not affiliated with, endorsed by, or sponsored by YouTube or Google LLC.</strong></p>
        <p>Are you a creator who would like your channel added, updated, or removed from the CouchWave guide? Contact us at <ContactEmail /> and we will update or remove your listing promptly.</p>
      </article>
    );
  }

  if (page === 'terms') {
    return (
      <article className="legal-page">
        <span className="guide-header__kicker">THE FINE PRINT</span>
        <h1>Terms of Service</h1>
        <h2>YouTube API Services &amp; Terms of Service</h2>
        <p>CouchWave uses YouTube API Services to display public channel and video metadata (such as titles, thumbnails, and durations) and plays videos via the official YouTube embedded player.</p>
        <p><strong>By using CouchWave, you are agreeing to be bound by the <CopyLink href="https://www.youtube.com/t/terms">YouTube Terms of Service</CopyLink>.</strong></p>
        <p>Please also review the <CopyLink href="https://www.google.com/policies/privacy">Google Privacy Policy</CopyLink>.</p>
        <h2>No Affiliation / Ownership</h2>
        <p>All video content remains the property of its respective creators and is subject to YouTube's terms and availability. CouchWave makes no guarantee that any particular channel or video will remain available.</p>
        <h2>Acceptable Use</h2>
        <p>CouchWave is provided “as is” for personal, non-commercial viewing, without warranties of any kind. Do not attempt to scrape, disrupt, or bypass the service or the embedded YouTube player.</p>
      </article>
    );
  }

  return (
    <article className="legal-page">
      <span className="guide-header__kicker">YOUR PRIVACY</span>
      <h1>Privacy Policy</h1>
      <h2>Overview</h2>
      <p>CouchWave is designed to work with <strong>no user accounts, no login, and no personal data collection</strong> by CouchWave.</p>
      <h2>YouTube API Services &amp; Google Privacy Policy</h2>
      <p>CouchWave uses YouTube API Services. For information on how Google and YouTube collect and process data when you watch embedded YouTube videos, please read the <CopyLink href="https://www.google.com/policies/privacy">Google Privacy Policy</CopyLink>. By using CouchWave, you also agree to the <CopyLink href="https://www.youtube.com/t/terms">YouTube Terms of Service</CopyLink>.</p>
      <h2>What Data CouchWave Accesses &amp; Stores</h2>
      <ul>
        <li><strong>No Google user data:</strong> CouchWave does not ask you to sign in with Google and does not access, collect, store, or share any private or authorized Google/YouTube account data.</li>
        <li><strong>Public YouTube metadata (server-side):</strong> Our server retrieves public channel and video metadata (titles, thumbnail URLs, durations, embeddability, and publish dates) from the YouTube Data API v3 to build the program guide. Cached metadata is refreshed or permanently deleted within 30 days.</li>
        <li><strong>Playback error reports:</strong> When an embedded video fails to load, your browser sends an anonymous report containing only the video ID, channel number, and YouTube error code so we can remove broken videos. Your IP address is used transiently for rate limiting and is not stored with reports.</li>
      </ul>
      <h2>Local Browser Storage &amp; Third-Party Cookies</h2>
      <ul>
        <li><strong>CouchWave localStorage:</strong> To remember your preferences without an account, CouchWave stores your favorite channels, recent channels, last-watched channel, and UI settings strictly in your browser's <code>localStorage</code> (under keys starting with <code>tt:</code>). This data never leaves your device. You can clear it at any time through your browser's site-data settings.</li>
        <li><strong>YouTube embedded player:</strong> When you tune in to a channel, CouchWave embeds the official YouTube player (<code>youtube.com</code>). Third parties—specifically YouTube/Google—may place, access, or recognize cookies or similar technologies on your browser and collect usage or device information in accordance with the <CopyLink href="https://www.google.com/policies/privacy">Google Privacy Policy</CopyLink>, including serving creator-enabled ads where applicable.</li>
      </ul>
      <h2>Children's Privacy</h2>
      <p>CouchWave is intended for general audiences and is not directed to children under 13. We exclude YouTube channels and videos designated as “Made for Kids” as well as child-focused channels.</p>
      <h2>Contact</h2>
      <p>For privacy questions or requests, contact <ContactEmail />.</p>
    </article>
  );
}
