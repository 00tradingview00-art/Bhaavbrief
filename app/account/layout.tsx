import AppClerkProvider from '@/components/AppClerkProvider'

// The sign-out button uses Clerk in the browser and crashes the page without this.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <AppClerkProvider>{children}</AppClerkProvider>
}
