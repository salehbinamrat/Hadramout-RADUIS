import { jwtVerify } from 'jose';

type AgentState = { sessionVersion: number; isActive: boolean };
type Claims = { agentId: string; phone: string; sessionVersion: number };

/** Verify the signature AND current account state; an unavailable lookup never grants access. */
export async function verifyAgentSession(token: string, secret: Uint8Array,
  lookup: (agentId: string) => PromiseLike<AgentState | null>): Promise<Claims | null> {
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'], requiredClaims: ['exp'] });
    const { agentId, phone, sessionVersion } = payload;
    if (typeof agentId !== 'string' || !agentId || typeof phone !== 'string' || !phone ||
        typeof sessionVersion !== 'number' || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0) return null;
    const agent = await lookup(agentId);
    if (!agent || agent.isActive !== true || agent.sessionVersion !== sessionVersion) return null;
    return { agentId, phone, sessionVersion };
  } catch {
    return null;
  }
}
