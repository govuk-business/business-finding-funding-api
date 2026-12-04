import crypto from 'node:crypto'
import type { Config } from './config'

// Checks the token a client sends to read the schemes.
//
// This is a temporary measure while the API runs on Heroku: a shared secret
// held by the API and by each client. See FF-206.

// A token shorter than this is too easy to guess.
const MIN_TOKEN_LENGTH = 32

export type TokenCheck = (authorization: string | undefined) => 'valid' | 'missing' | 'invalid'

// Stops the API starting in production with no token, or a weak one, so it
// is never left open by mistake.
export function checkTokenSettings (config: Config): void {
  if (!config.production) return

  if (config.apiTokens.length === 0) {
    throw new Error('API_TOKENS is not set. In production the API needs at least one token.')
  }
  if (config.apiTokens.some((token) => token.length < MIN_TOKEN_LENGTH)) {
    throw new Error(`A token in API_TOKENS is too short. Each must be at least ${MIN_TOKEN_LENGTH} characters.`)
  }
}

// Returns a function that checks an Authorization header against the valid
// tokens. They are compared in constant time, so the time taken does not
// show how much of a token was right.
export function tokenCheck (tokens: string[]): TokenCheck {
  const valid = tokens.map((token) => Buffer.from(token))

  return (authorization) => {
    if (!authorization) return 'missing'

    const given = /^Bearer (\S+)$/i.exec(authorization)?.[1]
    if (!given) return 'invalid'

    // timingSafeEqual needs two values of the same length. How long a
    // token is, is not a secret.
    const sent = Buffer.from(given)
    let found = false
    for (const token of valid) {
      if (token.length === sent.length && crypto.timingSafeEqual(token, sent)) found = true
    }
    return found ? 'valid' : 'invalid'
  }
}
