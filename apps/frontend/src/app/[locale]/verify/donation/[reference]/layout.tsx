import type { Metadata } from 'next';

// A receipt number is in the address. The page is for whoever holds the
// receipt, not for a search engine's index.
export const metadata: Metadata = {
  title: 'Donation receipt check — Rwanda Muslim Community',
  robots: { index: false, follow: false },
};

export default function DonationVerifyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
