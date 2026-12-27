/**
 * Server-side gateway to Claude (Vercel Function, POST /api/claude).
 *
 * The Anthropic API key lives only here, in the ANTHROPIC_API_KEY environment
 * variable, so it never reaches the browser. Only people signed in to this app
 * (a valid Supabase session) can use it, and only with the models and limits
 * below, so the endpoint can't be borrowed to run up the bill.
 */
import Anthropic from '@anthropic-ai/sdk'

const ALLOWED_MODELS = new Set(['claude-opus-5-5', 'claude-opus-4-7'])
const MAX_TOKENS_CAP = 16000
const FALLBACK_BETA = 'server-side-fallback-2026-07-01'

const reply = (status, body) => Response.json(body, { status })
const failure = (status, message) => reply(status, { error: { message } })

// The Supabase project the app signs in to. These two values are public (the
// browser bundle carries them too); the environment variables take precedence.
const supabaseUrl = () => process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const supabaseAnonKey = () => process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY

async function isSignedIn(request) {
  const header = request.headers.get('authorization') || ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!token) return false
  const res = await fetch(`${supabaseUrl()}/auth/v1/user`, {
    headers: { apikey: supabaseAnonKey(), Authorization: `Bearer ${token}` }
  })
  return res.ok
}

export async function POST(request) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return failure(500, 'AI is not set up on the server yet: add ANTHROPIC_API_KEY in Vercel → Settings → Environment Variables.')
  }
  if (!supabaseUrl() || !supabaseAnonKey()) {
    return failure(500, 'The server cannot check logins: add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel → Settings → Environment Variables.')
  }
  if (!(await isSignedIn(request))) {
    return failure(401, 'Your login has expired. Please sign in again.')
  }

  let body
  try {
    body = await request.json()
  } catch {
    return failure(400, 'Bad request.')
  }

  const { model, max_tokens, messages, system, output_config, fallbacks } = body || {}
  if (!ALLOWED_MODELS.has(model)) return failure(400, 'That AI model is not allowed.')
  if (!Array.isArray(messages) || messages.length === 0) return failure(400, 'Nothing to send to the AI.')

  const params = { model, max_tokens: Math.min(Number(max_tokens) || 1024, MAX_TOKENS_CAP), messages }
  if (system) params.system = system
  if (output_config) params.output_config = output_config

  const client = new Anthropic() // reads ANTHROPIC_API_KEY
  try {
    const message = fallbacks
      ? await client.beta.messages.create({ ...params, fallbacks, betas: [FALLBACK_BETA] })
      : await client.messages.create(params)
    return reply(200, message)
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      console.error('Anthropic rejected the API key')
      return failure(502, 'The AI key on the server was rejected. Check ANTHROPIC_API_KEY in Vercel.')
    }
    if (err instanceof Anthropic.RateLimitError) return failure(429, 'The AI is busy right now. Try again in a minute.')
    if (err instanceof Anthropic.APIError) {
      console.error('Anthropic API error', err.status, err.message)
      return failure(err.status && err.status < 500 ? 400 : 502, `AI error: ${err.message}`)
    }
    console.error('Claude gateway failure', err)
    return failure(502, 'Could not reach the AI service. Try again.')
  }
}
