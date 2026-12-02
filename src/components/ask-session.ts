/** Auth may emit SIGNED_IN on tab focus; only a new session is a new login. */
export function askSessionKey(session: { user: { id: string }; access_token: string } | null): string | null {
  if (!session) return null;
  try {
    const payload = session.access_token.split(".")[1];
    if (payload) {
      const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
      if (typeof claims.session_id === "string") return `${session.user.id}:${claims.session_id}`;
    }
  } catch { /* Unknown token format: keep the user boundary and sign-out reset. */ }
  return session.user.id;
}

export function isNewAskSession(previous: string | null, next: string | null): boolean {
  return previous !== next;
}