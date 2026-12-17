import { getAuth, getVerifiedUser, privateJson } from "@/features/auth/server"

export async function GET() {
  try {
    const auth = getAuth()
    if (!auth) throw new Error("Auth is not configured")
    const user = await getVerifiedUser(auth, { mintCookie: true })
    return privateJson({ user })
  } catch {
    return privateJson({ user: null, code: "AUTH_UNAVAILABLE" }, 503)
  }
}
