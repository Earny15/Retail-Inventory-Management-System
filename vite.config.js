import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// `npm run dev` doesn't run Vercel Functions, so serve /api/claude from the same
// file during development. The key comes from ANTHROPIC_API_KEY in .env, which
// (having no VITE_ prefix) is never put into the browser bundle.
function claudeApiInDev() {
  return {
    name: 'claude-api-in-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/api/claude', async (req, res) => {
        const env = loadEnv(server.config.mode, server.config.envDir || process.cwd(), '')
        for (const key of ['ANTHROPIC_API_KEY', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY']) {
          if (env[key] && !process.env[key]) process.env[key] = env[key]
        }
        try {
          const chunks = []
          for await (const chunk of req) chunks.push(chunk)
          const { POST } = await server.ssrLoadModule('/api/claude.js')
          const response = req.method === 'POST'
            ? await POST(new Request('http://localhost/api/claude', {
              method: 'POST',
              headers: { 'content-type': 'application/json', authorization: req.headers.authorization || '' },
              body: Buffer.concat(chunks)
            }))
            : new Response('Method not allowed', { status: 405 })
          res.statusCode = response.status
          res.setHeader('content-type', response.headers.get('content-type') || 'application/json')
          res.end(Buffer.from(await response.arrayBuffer()))
        } catch (err) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: { message: err.message } }))
        }
      })
    }
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), claudeApiInDev()],
  esbuild: {
    loader: 'jsx',
    include: /src\/.*\.[jt]sx?$/,
  },
  optimizeDeps: {
    disabled: false,
    force: true,
    esbuildOptions: {
      loader: {
        '.js': 'jsx',
      },
    },
  },
  build: {
    commonjsOptions: {
      include: [/node_modules/]
    }
  }
})