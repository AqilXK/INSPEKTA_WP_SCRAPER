export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type RouteContext = {
  params: Promise<{ path: string[] }>
}

const REQUEST_HOP_BY_HOP_HEADERS = [
  'connection',
  'content-length',
  'host',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]

const RESPONSE_HOP_BY_HOP_HEADERS = [
  ...REQUEST_HOP_BY_HOP_HEADERS,
  'content-encoding',
]

function errorResponse(message: string, status: number) {
  return Response.json({ error: message }, { status })
}

async function proxyToFlask(request: Request, context: RouteContext) {
  const configuredUrl = (process.env.FLASK_API_URL || 'http://127.0.0.1:5001').trim()
  let flaskUrl: URL
  try {
    flaskUrl = new URL(configuredUrl)
  } catch {
    console.error('FLASK_API_URL must be a valid absolute HTTP or HTTPS URL.')
    return errorResponse('The Flask API URL is invalid. Check the dashboard server configuration.', 500)
  }
  if (!['http:', 'https:'].includes(flaskUrl.protocol)
    || flaskUrl.username
    || flaskUrl.password
    || flaskUrl.search
    || flaskUrl.hash) {
    console.error('FLASK_API_URL must use HTTP or HTTPS and must not contain credentials, a query, or a fragment.')
    return errorResponse('The Flask API URL is invalid. Check the dashboard server configuration.', 500)
  }

  const { path } = await context.params
  const requestUrl = new URL(request.url)
  const targetUrl = new URL(
    `/api/${path.map((segment) => encodeURIComponent(segment)).join('/')}${requestUrl.search}`,
    flaskUrl,
  )
  const headers = new Headers(request.headers)
  for (const header of REQUEST_HOP_BY_HOP_HEADERS) headers.delete(header)

  try {
    const hasBody = request.method !== 'GET' && request.method !== 'HEAD' && request.body !== null
    const fetchOptions: RequestInit & { duplex?: 'half' } = {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      ...(hasBody ? { duplex: 'half' as const } : {}),
      cache: 'no-store',
      redirect: 'manual',
    }
    const upstream = await fetch(targetUrl, fetchOptions)
    const responseHeaders = new Headers(upstream.headers)
    for (const header of RESPONSE_HOP_BY_HOP_HEADERS) responseHeaders.delete(header)
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    })
  } catch (error) {
    console.error(`Could not proxy ${request.method} ${targetUrl.pathname} to Flask.`, error)
    return errorResponse('The Flask API could not be reached. Check the configured API port.', 502)
  }
}

export const GET = proxyToFlask
export const HEAD = proxyToFlask
export const POST = proxyToFlask
export const PUT = proxyToFlask
export const PATCH = proxyToFlask
export const DELETE = proxyToFlask
export const OPTIONS = proxyToFlask
