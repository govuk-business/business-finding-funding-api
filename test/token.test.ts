import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import Ajv2020 from 'ajv/dist/2020'
import { createApiApp } from '../src/app'
import { openApi } from '../src/openapi'
import type { SchemeStore } from '../src/store'
import { startApi, testDatabase, type TestDatabase, type TestServer } from './helpers'

// Reading the schemes needs a token, once any are set (FF-206).

// Made-up tokens. Two are valid at once, as when one is being replaced.
const TOKEN = 'a-made-up-token-for-the-tests-0001'
const NEW_TOKEN = 'a-made-up-token-for-the-tests-0002'

const ajv = new Ajv2020({ strict: false, validateFormats: false, allErrors: true })
ajv.addSchema({ $id: 'openapi', ...openApi })

let db: TestDatabase
let open: TestServer
let api: TestServer

before(async () => {
  db = await testDatabase()
  open = await startApi(db.pool)
  api = await startApi(db.pool, { apiTokens: [TOKEN, NEW_TOKEN] })
})

after(async () => {
  open.close()
  api.close()
  await db.close()
})

const get = async (path: string, authorization?: string): Promise<Response> =>
  await fetch(`${api.baseUrl}${path}`, { headers: authorization ? { Authorization: authorization } : {}, redirect: 'manual' })

async function assertRefused (res: Response, challenge: string, title: string): Promise<void> {
  const body = await res.json() as { title?: string }
  const validate = ajv.getSchema('openapi#/components/schemas/Problem')

  assert.equal(res.status, 401)
  assert.equal(res.headers.get('content-type'), 'application/problem+json; charset=utf-8')
  assert.equal(res.headers.get('www-authenticate'), challenge)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.ok(validate?.(body), ajv.errorsText(validate?.errors))
  assert.equal(body.title, title)
}

test('the schemes cannot be read without a token', async () => {
  for (const path of ['/v1/schemes', '/v1/schemes?type=loan', '/v1/schemes/example-growth-loan', '/v1/anything-else']) {
    await assertRefused(await get(path), 'Bearer', 'Token required')
  }
})

test('a token that is wrong, or not sent as a Bearer token, is refused', async () => {
  for (const authorization of [
    'Bearer a-made-up-token-for-the-tests-0003',
    `Bearer ${TOKEN}x`,
    `Bearer ${TOKEN.slice(0, -1)}`,
    'Bearer',
    `Basic ${TOKEN}`,
    TOKEN,
    `Bearer ${TOKEN} ${NEW_TOKEN}`
  ]) {
    await assertRefused(await get('/v1/schemes', authorization), 'Bearer error="invalid_token"', 'Token not recognised')
  }
})

test('a refusal does not repeat the token that was sent', async () => {
  const res = await get('/v1/schemes', 'Bearer a-made-up-token-for-the-tests-0003')
  assert.doesNotMatch(await res.text(), /0003/)
})

test('either valid token reads the schemes, with the same response as an open API', async () => {
  for (const path of ['/v1/schemes', '/v1/schemes?type=grant', '/v1/schemes/example-growth-loan']) {
    const expected = await (await fetch(`${open.baseUrl}${path}`)).json()

    for (const authorization of [`Bearer ${TOKEN}`, `Bearer ${NEW_TOKEN}`, `bearer ${TOKEN}`]) {
      const res = await get(path, authorization)

      assert.equal(res.status, 200)
      assert.equal(res.headers.get('cache-control'), 'private, max-age=300')
      assert.deepEqual(await res.json(), expected)
    }
  }
})

test('a scheme that does not exist is still reported, once a valid token is sent', async () => {
  assert.equal((await get('/v1/schemes/no-such-scheme', `Bearer ${TOKEN}`)).status, 404)
})

test('the health check, the specification and the documentation need no token', async () => {
  for (const path of ['/health', '/openapi.json', '/docs', '/docs/start.js', '/robots.txt']) {
    assert.equal((await get(path)).status, 200, path)
  }
  assert.equal((await get('/')).headers.get('location'), '/docs')
})

test('the specification says the schemes need a token', () => {
  assert.deepEqual(openApi.components.securitySchemes.token, {
    type: 'http',
    scheme: 'bearer',
    description: 'A token given to your service by the GOV.UK Business team.'
  })

  for (const path of Object.values(openApi.paths)) {
    assert.deepEqual(path.get.security, [{ token: [] }])
    assert.ok(path.get.responses[401])
  }
})

test('in production, the API does not start without a token, or with a short one', () => {
  const store: SchemeStore = { list: async () => ({ example: false, schemes: [] }), get: async () => undefined, check: async () => {} }
  const create = (apiTokens: string[], production = true): unknown => createApiApp({ port: 0, production, apiTokens }, store)

  assert.throws(() => create([]), /API_TOKENS is not set/)
  assert.throws(() => create([TOKEN, 'too-short']), /too short/)
  assert.doesNotThrow(() => create([TOKEN, NEW_TOKEN]))

  // Locally, the API stays open when no token is set.
  assert.doesNotThrow(() => create([], false))
})

test('an error while reading the schemes does not write the token to the logs', async (t) => {
  const logged: string[] = []
  t.mock.method(console, 'error', (...args: unknown[]) => { logged.push(args.map(String).join(' ')) })

  const store: SchemeStore = {
    list: async () => { throw new Error('The database could not be read') },
    get: async () => undefined,
    check: async () => {}
  }
  const broken = await startApi(store, { apiTokens: [TOKEN] })

  try {
    const res = await fetch(`${broken.baseUrl}/v1/schemes`, { headers: { Authorization: `Bearer ${TOKEN}` } })

    assert.equal(res.status, 500)
    assert.equal(logged.length, 1)
    assert.doesNotMatch(logged.join('\n'), new RegExp(TOKEN))
  } finally {
    broken.close()
  }
})
