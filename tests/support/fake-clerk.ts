// Stand-in for @clerk/nextjs/server in tests: the signed-in user is whatever the test sets.
export const signedIn: { userId: string | null } = { userId: null }
export async function auth() {
  return { userId: signedIn.userId }
}
