import './globals.css';

export const metadata = {
  title: 'Support Ayush Chandekar',
  description: 'Support Ayush Chandekar and follow his software engineering journey.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}