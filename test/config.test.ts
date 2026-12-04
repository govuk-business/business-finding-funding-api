import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LOCAL_DATABASE_URL, loadConfig } from '../src/config'

test('config uses the local database when nothing is set', () => {
  assert.deepEqual(loadConfig({}), { port: 3001, production: false, databaseUrl: LOCAL_DATABASE_URL, apiTokens: [] })
})

test('config reads settings from the environment', () => {
  assert.deepEqual(
    loadConfig({ PORT: '8080', NODE_ENV: 'production', DATABASE_URL: 'postgres://user:secret@db.example.com:5432/funding', API_TOKENS: 'first-token' }),
    { port: 8080, production: true, databaseUrl: 'postgres://user:secret@db.example.com:5432/funding', apiTokens: ['first-token'] }
  )
})

test('more than one token can be set, separated by commas', () => {
  assert.deepEqual(loadConfig({ API_TOKENS: ' first-token, second-token ,,' }).apiTokens, ['first-token', 'second-token'])
  assert.deepEqual(loadConfig({ API_TOKENS: '' }).apiTokens, [])
})

test('in production, the database must be set', () => {
  assert.equal(loadConfig({ NODE_ENV: 'production' }).databaseUrl, undefined)
})
